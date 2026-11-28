"""Map ruled PDF tables using their actual cells, including empty amount columns."""
import re
from datetime import datetime
from decimal import Decimal

from .schemas import TransactionRow


HEADERS = {
    "date": {"date", "transaction date", "txn date", "दिनांक", "तारीख"},
    "description": {"description", "particulars", "narration", "विवरण"},
    "debit": {"debit", "withdrawal", "withdrawals", "निकासी"},
    "credit": {"credit", "deposit", "deposits", "जमा"},
    "balance": {"balance", "running balance", "शेष", "शेष राशि"},
}
AMOUNT = re.compile(r"-?(?:\d+|\d{1,3}(?:,\d{3})+|\d{1,2}(?:,\d{2})+,\d{3})(?:\.\d{1,2})?")


def paise(cell):
    value = cell.strip().removeprefix("₹").strip()
    if value in {"", "-", "—"}:
        return None
    if not AMOUNT.fullmatch(value):
        raise ValueError("unreadable amount")
    return int(Decimal(value.replace(",", "")) * 100)


def header_map(cells):
    names = [" ".join(cell.casefold().split()) for cell in cells]
    mapping = {}
    for field, aliases in HEADERS.items():
        matches = [i for i, name in enumerate(names) if name in aliases]
        if len(matches) != 1:
            return None
        mapping[field] = matches[0]
    return mapping


def ocr_table(data):
    """Use aligned one-word column headings for unruled scans. Keep blank cells."""
    words = []
    for i, text in enumerate(data["text"]):
        if text.strip():
            height = data["height"][i]
            words.append((data["top"][i] + height / 2, data["left"][i], height, text.strip()))
    lines = []
    for word in sorted(words):
        if not lines or word[0] - lines[-1][0][0] > min(word[2], lines[-1][0][2]) * .6:
            lines.append([])
        lines[-1].append(word)
    table, starts = [], []
    for line in lines:
        ordered = sorted(line, key=lambda word: word[1])
        labels = [word[3] for word in ordered]
        if header_map(labels):
            # Admit a small left alignment variation, preserving heading order.
            starts = [x - height / 2 for _, x, height, _ in ordered]
            table.append(labels)
        elif starts:
            cells = [""] * len(starts)
            for _, x, _, text in ordered:
                col = max((i for i, start in enumerate(starts) if x >= start), default=0)
                cells[col] = (cells[col] + " " + text).strip()
            table.append(cells)
    return [table] if table else []


def map_tables(tables, page):
    rows, issues = [], []
    recognized = False
    line = 0
    for table in tables:
        columns = None
        for raw in table:
            line += 1
            cells = [str(cell or "").strip() for cell in raw]
            header = header_map(cells)
            if header:
                recognized = True
                columns = header
                continue
            if not columns or not any(cells):
                continue
            try:
                values = {field: cells[index] for field, index in columns.items()}
                day = values["date"]
                if "/" in day:
                    day = datetime.strptime(day, "%d/%m/%Y").date().isoformat()
                elif re.fullmatch(r"\d{2}-\d{2}-\d{4}", day):
                    day = datetime.strptime(day, "%d-%m-%Y").date().isoformat()
                debit = paise(values["debit"]) or 0
                credit = paise(values["credit"]) or 0
                if min(debit, credit) < 0 or bool(debit) == bool(credit):
                    raise ValueError("ambiguous transaction direction")
                row = TransactionRow(external_ref=f"p{page}-r{line}", date=day,
                                     description=values["description"], category="unknown",
                                     direction="DEBIT" if debit else "CREDIT",
                                     amount_paise=debit or credit, balance_paise=paise(values["balance"]),
                                     source_page=page, source_row=line)
                rows.append(row.model_dump(mode="json"))
            except (IndexError, ValueError):
                issues.append(f"Page {page}, table row {line}: check the date, amount columns and balance against the original.")
    return recognized, rows, issues
