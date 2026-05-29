# FILE: local_stt/stt_server.py
# PURPOSE: Server STT lokal berbasis Flask dan faster-whisper.
# INPUTS: JSON audio_base64, hints, language.
# OUTPUTS: JSON transkripsi, health, readiness.
# DEPENDENCIES: local_stt/requirements.txt
# TEST: curl http://127.0.0.1:8765/health
# JANGAN MODIFIKASI fungsi ini tanpa update test terkait
import base64
import os
import re
import tempfile
import threading
import time
import traceback
from statistics import mean
from flask import Flask, jsonify, request
from flask_cors import CORS

app = Flask(__name__)
CORS(app)

START_TIME = time.time()
model = None
model_ready = False
model_loading = True
model_error = None
active_model = None

try:
    import psutil
    RAM_GB = psutil.virtual_memory().total / 1e9
except Exception:
    RAM_GB = 0.0

def auto_model_from_ram():
    if RAM_GB >= 12:
        return "small"
    if RAM_GB >= 6:
        return "base"
    return "tiny"

RAM_AUTO_MODEL = auto_model_from_ram()
REQUESTED_MODEL = os.getenv("WHISPER_MODEL") or RAM_AUTO_MODEL
FALLBACK_MODEL = os.getenv("WHISPER_FALLBACK_MODEL", "base")
DEVICE = os.getenv("WHISPER_DEVICE", "cpu")
COMPUTE_TYPE = os.getenv("WHISPER_COMPUTE", "int8")
CONF_THRESHOLD = float(os.getenv("WHISPER_CONFIDENCE_THRESHOLD", "0.50"))
NO_SPEECH = float(os.getenv("WHISPER_NO_SPEECH_THRESHOLD", "0.6"))
VAD_THRESHOLD = float(os.getenv("WHISPER_VAD_THRESHOLD", "0.5"))

def load_one(name):
    from faster_whisper import WhisperModel
    return WhisperModel(name, device=DEVICE, compute_type=COMPUTE_TYPE)

def load_model_background():
    global model, model_ready, model_loading, model_error, active_model
    model_loading = True
    for candidate in [REQUESTED_MODEL, FALLBACK_MODEL, "tiny"]:
        try:
            model = load_one(candidate)
            active_model = candidate
            model_error = None
            model_ready = True
            model_loading = False
            return
        except Exception:
            model_error = traceback.format_exc()
            model_ready = False
    model_loading = False

def clean_text(text):
    s = (text or "").lower()
    repl = [
        ("cetak setruk", "cetak struk"), ("print setruk", "print struk"),
        ("setruk", "struk"), ("struck", "struk"), ("di bayar", "dibayar"),
        ("perint", "print"), ("mi instan", "mie instan"), ("indomi", "indomie"),
        ("telor", "telur"), ("litter", "liter"), ("litre", "liter"),
        ("kilo gram", "kilogram"), ("limajuta", "lima juta"),
        ("sepuluhribu", "sepuluh ribu"), ("duapuluh", "dua puluh"),
        ("setok", "stok"), ("retour", "retur"), ("diskun", "diskon")
    ]
    for a, b in repl:
        s = s.replace(a, b)
    s = re.sub(r"\[.*?\]", " ", s)
    s = re.sub(r"\(.*?\)", " ", s)
    s = re.sub(r"[♪♫]", " ", s)
    s = re.sub(r"\b(eh|em|hmm|uh|um|anu|hah)\b", " ", s)
    return re.sub(r"\s+", " ", s).strip()

@app.get("/health")
def health():
    return jsonify({
        "ok": True,
        "ready": bool(model_ready),
        "loading": bool(model_loading),
        "model": active_model,
        "requested_model": REQUESTED_MODEL,
        "fallback_model": FALLBACK_MODEL,
        "device": DEVICE,
        "compute_type": COMPUTE_TYPE,
        "error": model_error,
        "uptime_sec": round(time.time() - START_TIME, 2),
        "ram_gb": round(RAM_GB, 2),
        "ram_auto_model": RAM_AUTO_MODEL
    }), 200

@app.get("/ready")
def ready():
    return (jsonify({"ok": True, "ready": True}), 200) if model_ready else (jsonify({"ok": False, "ready": False}), 503)

@app.post("/transcribe")
def transcribe():
    if not model_ready:
        return jsonify({"ok": False, "code": "MODEL_LOADING"}), 200
    try:
        data = request.get_json(force=True, silent=True) or {}
        raw = data.get("audio_base64") or ""
        if "," in raw:
            raw = raw.split(",", 1)[1]
        audio = base64.b64decode(raw)
        if not audio:
            return jsonify({"ok": False, "code": "EMPTY"}), 200
        with tempfile.NamedTemporaryFile(delete=False, suffix=".webm") as f:
            f.write(audio)
            tmp = f.name
        prompt = ("Kasir warung Indonesia. Perintah: tambahkan gula satu kilogram, "
                  "tambahkan beras dua kilogram, dibayar lima puluh ribu rupiah, "
                  "dibayar lima juta rupiah, cetak struk, ubah harga gula menjadi "
                  "tujuh belas ribu rupiah, diskon sepuluh persen, batalkan item terakhir.")
        segments, _ = model.transcribe(
            tmp, language="id", initial_prompt=prompt, vad_filter=True,
            vad_parameters={"threshold": VAD_THRESHOLD, "min_silence_duration_ms": 600, "speech_pad_ms": 300},
            no_speech_threshold=NO_SPEECH, word_timestamps=True
        )
        texts, probs = [], []
        for seg in segments:
            texts.append(seg.text or "")
            for w in getattr(seg, "words", []) or []:
                if getattr(w, "probability", None) is not None:
                    probs.append(float(w.probability))
        os.unlink(tmp)
        text = clean_text(" ".join(texts))
        if not text:
            return jsonify({"ok": False, "code": "EMPTY"}), 200
        conf = mean(probs) if probs else 0.0
        resp = {"ok": True, "text": text, "confidence": round(conf, 3)}
        if conf < CONF_THRESHOLD:
            resp["low_confidence"] = True
        return jsonify(resp), 200
    except Exception as e:
        return jsonify({"ok": False, "code": "ERROR", "detail": str(e)}), 200

threading.Thread(target=load_model_background, daemon=True).start()

if __name__ == "__main__":
    app.run(host="127.0.0.1", port=8765, debug=False, threaded=True)
