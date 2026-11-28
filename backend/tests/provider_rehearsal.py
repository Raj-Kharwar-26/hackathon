"""Exercise installed providers with fictional data, one capability at a time."""
import argparse
import tempfile
import wave
from pathlib import Path
from uuid import uuid4

from app.config import settings
from app.providers import intake_proposal, run_model_task


def scan():
    from PIL import Image, ImageDraw, ImageFont
    from app.documents import extract
    page = Image.new("RGB", (1360, 360), "white")
    draw = ImageDraw.Draw(page)
    font = ImageFont.truetype("arial.ttf", 28)
    cells = [["Date", "Description", "Debit", "Credit", "Balance"],
             ["01/07/2026", "Sale", "", "1200.50", "1250.50"],
             ["02/07/2026", "Supplies", "50.00", "", "1200.50"]]
    for i, row in enumerate(cells):
        for x, value in zip([25, 290, 660, 865, 1090], row):
            draw.text((x, 40 + i * 65), value, fill="black", font=font)
    with tempfile.TemporaryDirectory() as temp:
        settings.storage_dir = Path(temp)
        path = Path(temp) / (str(uuid4()) + ".pdf")
        page.save(path, resolution=144)
        report = extract(path.name)
        observed = [(row["date"], row["direction"], row["amount_paise"], row["balance_paise"]) for row in report["rows"]]
        expected = [("2026-07-01", "CREDIT", 120050, 125050), ("2026-07-02", "DEBIT", 5000, 120050)]
        assert observed == expected, (observed, report["pages"], report["warnings"])
        print("Scanned PDF matched both source dates, directions, amounts and balances.")


def voice(locale):
    text = {"en": "I need a business loan for my grocery shop.", "hi": "मुझे अपनी दुकान के लिए ऋण चाहिए।"}[locale]
    with tempfile.TemporaryDirectory() as temp:
        path = str(Path(temp) / "voice.wav")
        run_model_task("tts", dict(locale=locale, text=text, output=path))
        result = run_model_task("whisper", dict(language=locale, path=path))
        print(locale, result["transcript"], flush=True)
        assert result["transcript"].strip()


def mixed_voice():
    with tempfile.TemporaryDirectory() as temp:
        parts = []
        for locale, text in [("hi", "मेरी किराना दुकान है।"), ("en", "I need a loan for inventory.")]:
            path = Path(temp) / (locale + ".wav")
            run_model_task("tts", dict(locale=locale, text=text, output=str(path)))
            with wave.open(str(path)) as audio:
                params = audio.getparams()
                parts.append((params, audio.readframes(params.nframes)))
        path = Path(temp) / "mixed.wav"
        with wave.open(str(path), "wb") as output:
            output.setparams(parts[0][0])
            for params, samples in parts:
                assert params[:3] == parts[0][0][:3]
                output.writeframes(samples)
        result = run_model_task("whisper", dict(language=None, path=str(path)))
        print(result["transcript"])
        assert result["transcript"].strip()


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("check", choices=["scan", "en", "hi", "mixed", "retrieval", "intake"])
    check = parser.parse_args().check
    if check == "scan":
        scan()
    elif check in {"en", "hi"}:
        voice(check)
    elif check == "mixed":
        mixed_voice()
    elif check == "retrieval":
        from app.platform_rules import search
        result = search("मेरी मासिक किस्त की कवरेज कैसे जाँची जाती है?", semantic=True)
        print(result["citations"][0]["id"])
        assert result["citations"][0]["id"] == "PLAT-COV-01"
    else:
        fields = intake_proposal("I need a loan of fifty thousand rupees for inventory in my grocery shop.")
        print(fields)
        assert fields.get("amount_paise") == 5000000
        assert "tenure_months" not in fields and "obligations_paise" not in fields
