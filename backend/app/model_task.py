"""Bounded subprocess entry point. Receives JSON over stdin; no document shell interpolation."""
import json
import sys
import wave
from pathlib import Path
from .config import settings
from .errors import DomainError, ProviderUnavailable


def execute(task, payload):
    if task == "ocr":
        from .documents import extract
        return extract(payload["object_key"])
    if task == "whisper":
        from .providers import availability
        if not availability()["whisper"]["configured"]:
            raise ProviderUnavailable("faster-whisper model")
        from faster_whisper import WhisperModel
        from faster_whisper.audio import decode_audio
        audio = decode_audio(payload["path"], sampling_rate=16000)
        if len(audio) > 16000 * 120:
            raise DomainError("AUDIO_TOO_LONG", "Use a recording of at most 120 seconds.")
        if len(audio) < 1600:
            raise DomainError("EMPTY_AUDIO", "Recording is too short to transcribe.")
        model = WhisperModel(settings.whisper_model_path, device=settings.whisper_device,
                             compute_type=settings.whisper_compute_type, local_files_only=True, cpu_threads=2)
        language = payload.get("language")
        if language is None:
            language, _, _ = model.detect_language(audio=audio)
        # Supply loan vocabulary without suggesting any particular amount, rate or term.
        prompt = "लोन, लाख रुपये, सालाना ब्याज दर, इंटरेस्ट रेट, प्रतिशत, महीने, किस्त, ईएमआई।"
        segments, info = model.transcribe(audio, language=language, task="transcribe", beam_size=5,
                                          initial_prompt=prompt if language == "hi" else None,
                                          vad_filter=True, condition_on_previous_text=False)
        text = " ".join(s.text.strip() for s in segments).strip()
        if not text:
            raise DomainError("NO_SPEECH", "No speech was detected. Record again or type your answer.")
        return {"transcript": text[:4000], "language": info.language, "requires_confirmation": True}
    if task == "embeddings":
        quantized = Path(settings.embedding_model_path, "onnx/model_qint8_avx512_vnni.onnx")
        if quantized.is_file():
            import numpy as np
            import onnxruntime as ort
            from tokenizers import Tokenizer
            tokenizer = Tokenizer.from_file(str(Path(settings.embedding_model_path, "tokenizer.json")))
            tokenizer.enable_truncation(max_length=512)
            tokenizer.enable_padding(pad_id=1, pad_token="<pad>")
            options = ort.SessionOptions()
            options.intra_op_num_threads = 2
            session = ort.InferenceSession(str(quantized), sess_options=options, providers=["CPUExecutionProvider"])
            prefix = "query: " if payload.get("query") else "passage: "
            vectors = []
            for offset in range(0, len(payload["texts"]), 8):
                batch = tokenizer.encode_batch([prefix + text for text in payload["texts"][offset:offset+8]])
                mask = np.array([item.attention_mask for item in batch], dtype=np.int64)
                inputs = dict(input_ids=np.array([item.ids for item in batch], dtype=np.int64),
                              attention_mask=mask, token_type_ids=np.zeros_like(mask))
                hidden = session.run(None, {i.name: inputs[i.name] for i in session.get_inputs()})[0]
                pooled = (hidden * mask[..., None]).sum(axis=1) / mask.sum(axis=1, keepdims=True)
                vectors.extend((pooled / np.linalg.norm(pooled, axis=1, keepdims=True)).tolist())
            return {"vectors": vectors}
        from sentence_transformers import SentenceTransformer
        model = SentenceTransformer(settings.embedding_model_path, local_files_only=True, trust_remote_code=False, device="cpu")
        prefix = "query: " if payload.get("query") else "passage: "
        vectors = model.encode([prefix + t for t in payload["texts"]], normalize_embeddings=True, show_progress_bar=False)
        return {"vectors": vectors.tolist()}
    if task == "tts":
        import subprocess
        import os
        locale = payload["locale"]
        model = settings.tts_voice_hi if locale == "hi" else settings.tts_voice_en
        if not model or not Path(model).is_file():
            raise ProviderUnavailable(f"Piper {locale} voice")
        subprocess.run([settings.piper_cmd, "--model", model, "--output_file", payload["output"]],
                       input=payload["text"], text=True, encoding="utf-8", capture_output=True,
                       check=True, timeout=settings.model_timeout_seconds,
                       env={**os.environ, "PYTHONUTF8": "1"})
        with wave.open(payload["output"]) as audio:
            if audio.getnframes() <= 0:
                raise ProviderUnavailable("Piper speech output")
        return {"ok": True}
    raise DomainError("INVALID_TASK", "Unknown model task.")


if __name__ == "__main__":
    try:
        result = execute(sys.argv[1], json.load(sys.stdin))
        print(json.dumps(result, ensure_ascii=True))
    except DomainError as error:
        print(json.dumps({"error": error.code, "message": error.message, "status": error.status}))
    except Exception as error:
        # Keep document contents and exception details out of user-facing output.
        print(f"Local {sys.argv[1]} task failed with {type(error).__name__}.", file=sys.stderr)
        print(json.dumps({"error": "PROCESSING_FAILED", "message": "Local processing failed. Check installed runtimes and retry with a supported file.", "status": 503}))
