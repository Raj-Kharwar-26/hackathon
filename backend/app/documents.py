import csv
import hashlib
import io
import json
import re
import warnings
from datetime import date, datetime
from decimal import Decimal, InvalidOperation
from pathlib import Path
from uuid import uuid4
from PIL import Image, ImageOps
from pypdf import PdfReader
from .config import settings
from .errors import DomainError, ProviderUnavailable
from .schemas import TransactionRow
from .statement_tables import map_tables, ocr_table

Image.MAX_IMAGE_PIXELS = 20_000_000


def storage_path(key: str):
    root = settings.storage_dir.resolve()
    candidate = (root / key).resolve()
    if candidate.parent != root or not re.fullmatch(r"[a-f0-9-]+\.(pdf|png|jpg|csv|wav|webm|mp3|ogg|mp4)", key):
        raise DomainError("INVALID_OBJECT", "Invalid private object reference.")
    return candidate


def validate_upload(data: bytes, filename: str):
    if not data or len(data) > settings.upload_max_bytes:
        raise DomainError("INVALID_SIZE", "Choose a non-empty file smaller than 10 MiB.", 413)
    suffix = Path(filename).suffix.lower()
    try:
        if suffix == ".csv":
            text = data.decode("utf-8-sig")
            parse_csv(text)
            return ".csv", "text/csv"
        if suffix == ".pdf" and data.startswith(b"%PDF-"):
            reader = PdfReader(io.BytesIO(data), strict=True)
            if reader.is_encrypted:
                raise DomainError("ENCRYPTED_PDF", "Provide an unlocked PDF; passwords are not collected.")
            if not 1 <= len(reader.pages) <= settings.max_pdf_pages:
                raise DomainError("PAGE_LIMIT", f"PDF must contain 1 to {settings.max_pdf_pages} pages.")
            if reader.trailer["/Root"].get("/OpenAction") or reader.trailer["/Root"].get("/AA"):
                raise DomainError("ACTIVE_PDF", "PDF with embedded actions is not supported.")
            return ".pdf", "application/pdf"
        if suffix in {".png", ".jpg", ".jpeg"}:
            with warnings.catch_warnings():
                warnings.simplefilter("error", Image.DecompressionBombWarning)
                with Image.open(io.BytesIO(data)) as image:
                    if image.format not in {"PNG", "JPEG"} or image.width * image.height > Image.MAX_IMAGE_PIXELS:
                        raise DomainError("INVALID_IMAGE", "Use a PNG/JPEG below 20 megapixels.")
                    kind = image.format
                    image.verify()
            return (".png", "image/png") if kind == "PNG" else (".jpg", "image/jpeg")
    except DomainError:
        raise
    except Exception:
        raise DomainError("INVALID_DOCUMENT", "The file is unreadable, corrupt or has an unsupported structure.")
    raise DomainError("UNSUPPORTED_FILE", "Choose a PDF, PNG, JPEG or UTF-8 CSV with matching file content.")


def save_file(data: bytes, extension: str):
    settings.storage_dir.mkdir(parents=True, exist_ok=True)
    key = f"{uuid4()}{extension}"
    path = storage_path(key)
    with path.open("xb") as stream:
        stream.write(data)
    try:
        path.chmod(0o600)
    except OSError:
        pass
    return key, hashlib.sha256(data).hexdigest()


def parse_csv(text):
    reader = csv.DictReader(io.StringIO(text))
    required = {"transaction_id", "date", "direction", "amount_inr", "category"}
    if not reader.fieldnames or not required.issubset(reader.fieldnames):
        raise DomainError("CSV_HEADER", "Required header: transaction_id,date,direction,amount_inr,category. Optional: description,balance_inr.")
    rows, seen = [], set()
    for index, raw in enumerate(reader, 2):
        if index > 10001:
            raise DomainError("ROW_LIMIT", "Maximum 10,000 transactions per file.")
        try:
            if None in raw or any(v is None for v in raw.values()):
                raise ValueError("Column count mismatch")
            if not re.fullmatch(r"\d+(?:\.\d{1,2})?", raw["amount_inr"].strip()):
                raise ValueError("Use a plain positive INR amount")
            amount = Decimal(raw["amount_inr"])
            if not amount.is_finite() or amount.as_tuple().exponent < -2:
                raise ValueError("Amount must have at most two decimal places")
            bal = raw.get("balance_inr", "").strip()
            if bal and not re.fullmatch(r"-?\d+(?:\.\d{1,2})?", bal):
                raise ValueError("Use a plain INR balance")
            balance = Decimal(bal) if bal else None
            if balance is not None and (not balance.is_finite() or balance.as_tuple().exponent < -2):
                raise ValueError("Invalid balance")
            row = TransactionRow(external_ref=raw["transaction_id"], date=raw["date"], description=raw.get("description", ""),
                                 direction=raw["direction"], amount_paise=int(amount * 100),
                                 balance_paise=int(balance * 100) if balance is not None else None,
                                 category={"other_operating": "operating_other", "debt_payment": "debt"}.get(
                                     raw["category"].strip().lower(), raw["category"].strip().lower()),
                                 source_page=1, source_row=index)
            if row.external_ref in seen:
                raise ValueError("Duplicate transaction ID")
            seen.add(row.external_ref)
            rows.append(row.model_dump(mode="json"))
        except (ValueError, InvalidOperation, OverflowError):
            raise DomainError("CSV_ROW", f"Row {index} contains an invalid value, duplicate ID or date.", fields={"row": index})
    if not rows:
        raise DomainError("EMPTY_CSV", "CSV contains no transactions.")
    return rows


def parse_statement_lines(text, page):
    """Conservative parser: explicit date|description|CREDIT/DEBIT|INR|balance.

    Other bank layouts retain extracted evidence for manual review; never guess a debit column.
    """
    rows = []
    pattern = re.compile(r"^(\d{4}-\d{2}-\d{2}|\d{2}/\d{2}/\d{4})\s*\|\s*(.*?)\s*\|\s*(CREDIT|DEBIT)\s*\|\s*([\d,]+\.\d{2})\s*\|\s*(-?[\d,]+\.\d{2})\s*$")
    for index, line in enumerate(text.splitlines(), 1):
        match = pattern.match(line.strip())
        if not match:
            continue
        raw_date, desc, direction, amount, balance = match.groups()
        try:
            iso = datetime.strptime(raw_date, "%d/%m/%Y").date().isoformat() if "/" in raw_date else raw_date
            row = TransactionRow(external_ref=f"p{page}-r{index}", date=iso, description=desc, direction=direction,
                                 amount_paise=int(Decimal(amount.replace(",", "")) * 100),
                                 balance_paise=int(Decimal(balance.replace(",", "")) * 100),
                                 category="unknown", source_page=page, source_row=index)
            rows.append(row.model_dump(mode="json"))
        except ValueError:
            continue
    return rows


def parse_reference_transaction_lines(text, page):
    """Parse explicit reference/date/direction/amount/category/description/balance rows.

    This format is used by LoanSaathi's synthetic statements. Every field is
    labeled in the source text, so no debit/credit inference is required.
    """
    rows = []
    pattern = re.compile(
        r"^([A-Z]{2,12}[0-9]+)\s+(\d{4}-\d{2}-\d{2})\s+(CREDIT|DEBIT)\s+"
        r"([\d,]+\.\d{2})\s+([a-z][a-z_]*)\s+(.+?)\s+(-?[\d,]+\.\d{2})$",
        re.IGNORECASE,
    )
    for index, line in enumerate(text.splitlines(), 1):
        match = pattern.fullmatch(line.strip())
        if not match:
            continue
        ref, raw_date, direction, amount, category, description, balance = match.groups()
        category = {"other_operating": "operating_other", "debt_payment": "debt"}.get(category.lower(), category.lower())
        try:
            row = TransactionRow(
                external_ref=ref,
                date=raw_date,
                description=description,
                direction=direction.upper(),
                amount_paise=int(Decimal(amount.replace(",", "")) * 100),
                balance_paise=int(Decimal(balance.replace(",", "")) * 100),
                category=category,
                source_page=page,
                source_row=index,
            )
            rows.append(row.model_dump(mode="json"))
        except (ValueError, InvalidOperation, OverflowError):
            continue
    return rows


def ocr_image(image):
    import pytesseract
    pytesseract.pytesseract.tesseract_cmd = settings.tesseract_cmd
    try:
        local_packs = Path("models/tessdata").resolve()
        config = "--tessdata-dir models/tessdata" if local_packs.is_dir() else ""
        languages = set(pytesseract.get_languages(config=config))
        required = set(settings.ocr_languages.split("+"))
        if not required <= languages:
            raise ProviderUnavailable("Tesseract Hindi/English language packs")
        prepared = ImageOps.autocontrast(ImageOps.grayscale(ImageOps.exif_transpose(image)))
        data = pytesseract.image_to_data(prepared, lang=settings.ocr_languages, config=config, timeout=45, output_type=pytesseract.Output.DICT)
        lines, confidence = {}, []
        for i, word in enumerate(data["text"]):
            if not word.strip():
                continue
            key = (data["block_num"][i], data["par_num"][i], data["line_num"][i])
            lines.setdefault(key, []).append(word)
            value = float(data["conf"][i])
            if value >= 0:
                confidence.append(value)
        text = "\n".join(" ".join(words) for words in lines.values())
        return text, round(sum(confidence) / len(confidence), 1) if confidence else 0, ocr_table(data)
    except (FileNotFoundError, pytesseract.TesseractNotFoundError):
        raise ProviderUnavailable("Tesseract OCR")


def extract(key):
    path = storage_path(key)
    pages, rows, review_warnings = [], [], []
    if path.suffix == ".csv":
        rows = parse_csv(path.read_text(encoding="utf-8-sig"))
        return dict(pages=[], rows=rows, warnings=[], method="csv", requires_confirmation=True)
    if path.suffix == ".pdf":
        import pdfplumber
        import pypdfium2 as pdfium
        with pdfplumber.open(path) as pdf:
            for index, page in enumerate(pdf.pages, 1):
                text = (page.extract_text() or "")[:100000]
                confidence, method = None, "pdf_text"
                if len(text.strip()) < 30:
                    with pdfium.PdfDocument(path) as rendered:
                        pdf_page = rendered[index - 1]
                        width, height = pdf_page.get_size()
                        scale = min(2, (20_000_000 / max(1, width * height)) ** 0.5)
                        bitmap = pdf_page.render(scale=scale)
                        image = bitmap.to_pil()
                        try:
                            text, confidence, tables = ocr_image(image)
                        finally:
                            image.close()
                            bitmap.close()
                            pdf_page.close()
                    method = "tesseract"
                pages.append(dict(page=index, text=text, confidence=confidence, method=method))
                recognized, table_rows, issues = map_tables(page.extract_tables() if method == "pdf_text" else tables, index)
                page_rows = table_rows if recognized else (
                    parse_reference_transaction_lines(text, index) or parse_statement_lines(text, index)
                )
                rows.extend(page_rows)
                review_warnings.extend(issues)
                if not page_rows:
                    review_warnings.append(f"Page {index}: no mapped transactions. Review this page before confirming coverage.")
    else:
        with Image.open(path) as image:
            text, confidence, tables = ocr_image(image)
        pages.append(dict(page=1, text=text[:100000], confidence=confidence, method="tesseract"))
        recognized, table_rows, review_warnings = map_tables(tables, 1)
        rows = table_rows if recognized else parse_statement_lines(text, 1)
    return dict(pages=pages, rows=rows,
                warnings=["Review all extracted rows and categories. OCR does not verify authenticity."] + review_warnings +
                         ([] if rows else ["This layout was not mapped automatically. Review page text and enter transactions or request local AI extraction."]),
                method="document_extraction", requires_confirmation=True)


def assess_document_quality(data: bytes, filename: str) -> dict:
    """
    Evaluates visual document readability (blur, lighting, dimensions)
    before running heavy OCR processing jobs.
    """
    from PIL import Image, ImageFilter, ImageStat
    suffix = Path(filename).suffix.lower()
    if suffix not in {".png", ".jpg", ".jpeg"}:
        return {"acceptable": True, "quality_score": 100, "issues": [], "issues_hi": [], "status": "PASS"}

    try:
        with Image.open(io.BytesIO(data)) as img:
            gray = img.convert("L")
            stat = ImageStat.Stat(gray)
            mean_brightness = stat.mean[0]

            issues = []
            issues_hi = []
            score = 100

            if img.width < 500 or img.height < 500:
                score -= 30
                issues.append("Low image resolution. Higher resolution ensures clear numbers.")
                issues_hi.append("तस्वीर का रिज़ॉल्यूशन कम है। स्पष्ट अंकों के लिए उच्च रिज़ॉल्यूशन की आवश्यकता है।")

            if mean_brightness < 35:
                score -= 35
                issues.append("Document photo is too dark. Please take it in better lighting.")
                issues_hi.append("दस्तावेज़ की तस्वीर बहुत धुंधली या अंधेरी है। कृपया बेहतर रोशनी में लें।")

            if mean_brightness > 240:
                score -= 35
                issues.append("High glare or flash detected over the page.")
                issues_hi.append("पन्ने पर अत्यधिक चमक या फ्लैश की चमक पाई गई है।")

            edges = gray.filter(ImageFilter.FIND_EDGES)
            edge_var = ImageStat.Stat(edges).var[0]
            if edge_var < 50:
                score -= 40
                issues.append("Image appears blurred. Keep camera steady and in focus.")
                issues_hi.append("तस्वीर धुंधली लग रही है। कृपया कैमरे को स्थिर रखें।")

            return {
                "acceptable": score >= 50,
                "quality_score": max(10, min(100, score)),
                "dimensions": {"width": img.width, "height": img.height},
                "brightness": round(mean_brightness, 1),
                "issues": issues,
                "issues_hi": issues_hi,
                "status": "PASS" if score >= 80 else "REVIEW_RECOMMENDED" if score >= 50 else "RETAKE_RECOMMENDED"
            }
    except Exception:
        return {"acceptable": True, "quality_score": 80, "issues": [], "issues_hi": [], "status": "UNKNOWN"}
