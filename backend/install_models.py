"""Download public model artifacts. Application inference remains offline."""
import hashlib
import json
import shutil
from pathlib import Path
from urllib.request import urlopen


ROOT = Path(__file__).resolve().parent / "models"
VOICES = ("en/en_US/lessac/medium/en_US-lessac-medium", "hi/hi_IN/pratham/medium/hi_IN-pratham-medium")
MODELS = [
    ("rhasspy/piper-voices", "voices", [stem + suffix for stem in VOICES for suffix in (".onnx", ".onnx.json")]
     + [stem.rsplit("/", 1)[0] + "/MODEL_CARD" for stem in VOICES]),
    ("Systran/faster-whisper-small", "whisper-small", ["config.json", "model.bin", "tokenizer.json", "vocabulary.txt"]),
    ("intfloat/multilingual-e5-small", "multilingual-e5-small", ["onnx/model_qint8_avx512_vnni.onnx", "tokenizer.json"]),
]


def install(repo, folder, files):
    with urlopen(f"https://huggingface.co/api/models/{repo}?blobs=true", timeout=90) as response:
        manifest = json.load(response)
    entries = {item["rfilename"]: item for item in manifest["siblings"]}
    for name in files:
        meta = entries[name]
        dest = ROOT / folder / name
        dest.parent.mkdir(parents=True, exist_ok=True)
        checksum = meta.get("lfs", {}).get("sha256")
        def valid(path):
            if not path.exists() or path.stat().st_size != meta["size"]:
                return False
            if checksum:
                with path.open("rb") as stream:
                    return hashlib.file_digest(stream, "sha256").hexdigest() == checksum
            return True
        if valid(dest):
            continue
        print(f"Downloading {folder}/{name}", flush=True)
        url = f"https://huggingface.co/{repo}/resolve/{manifest['sha']}/{name}?download=true"
        partial = dest.with_suffix(dest.suffix + ".partial")
        with urlopen(url, timeout=180) as response, partial.open("wb") as out:
            shutil.copyfileobj(response, out)
        if not valid(partial):
            raise ValueError(f"Incomplete download for {name}")
        partial.replace(dest)


if __name__ == "__main__":
    for model in MODELS:
        install(*model)
