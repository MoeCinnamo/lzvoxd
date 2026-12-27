#!/usr/bin/env python3
"""Lightweight local HTTP worker exposing /health, /asr (FunASR), and /tts (Piper TTS).

Reads unified settings from config.json (override path with --config <path>).
Supports Chinese (zh), English (en), and Japanese (ja) with OpenVINO/multi-vendor GPU fallback:
NPU (OpenVINO) -> GPU (NVIDIA CUDA / AMD ROCm / Intel XPU / OpenVINO / DirectML) -> CPU.
"""

from __future__ import annotations

import argparse
import base64
from datetime import datetime
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import warnings
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

try:
    from .hardware import (
        hardware_DetectDetails,
        hardware_ResolveFunAsrDevice,
        hardware_SelectDevice,
        hardware_SelectDevices,
    )
except ImportError:
    from hardware import (
        hardware_DetectDetails,
        hardware_ResolveFunAsrDevice,
        hardware_SelectDevice,
        hardware_SelectDevices,
    )

# Suppress benign SyntaxWarning emitted by third-party `jamo` package on Python 3.12+.
warnings.filterwarnings("ignore", category=SyntaxWarning, module=r"^jamo(\.|$)")


def worker_LoadConfig(config_path: str) -> dict:
    """Load unified config.json from disk, returning defaults when missing."""
    if not os.path.exists(config_path):
        return {}
    with open(config_path, "r", encoding="utf-8") as fh:
        data = json.load(fh)
    return data if isinstance(data, dict) else {}


_DEFAULT_CONFIG_PATH = os.path.abspath(
    os.path.join(os.path.dirname(__file__), "..", "..", "..", "config.json")
)
DEFAULT_MODELS_DIR = os.path.realpath(os.path.join(os.path.dirname(__file__), "..", "models"))
DEFAULT_ASR_MODELS_DIR = os.path.realpath(os.path.join(DEFAULT_MODELS_DIR, "asr"))
DEFAULT_TTS_MODELS_DIR = DEFAULT_MODELS_DIR
DEFAULT_MODEL_SOURCE = "modelscope"
_SUPPORTED_MODEL_SOURCES = {
    "modelscope": "modelscope",
    "ms": "modelscope",
    "huggingface": "huggingface",
    "hf": "huggingface",
}
WORKER_HOST = "127.0.0.1"
WORKER_PORT = 27322
HARDWARE_MODE = "auto"
MODEL_SOURCE = DEFAULT_MODEL_SOURCE
DEFAULT_VOICE = "zh_CN-huayan-medium"
DEFAULT_TTS_MODEL_PATH = ""
DEFAULT_TTS_MODEL_REPO = "Trelis/piper-zh-cn-huayan-medium"
PIPER_BIN = "piper"
ASR_MODELS_DIR = DEFAULT_ASR_MODELS_DIR
TTS_MODELS_DIR = DEFAULT_TTS_MODELS_DIR
DEFAULT_ASR_MODEL = "iic/SenseVoiceSmall"

_HW_DETAILS = hardware_DetectDetails()
_AVAILABLE_DEVICES = _HW_DETAILS["available_devices"]
_ACTIVE_DEVICES = hardware_SelectDevices(HARDWARE_MODE, _AVAILABLE_DEVICES)
_ACTIVE_DEVICE = _ACTIVE_DEVICES[0]
_ASR_CACHE: dict[str, object] = {}
_ASR_LOCK = threading.Lock()


def worker_NormalizeModelSource(source: str | None) -> str:
    """Normalize and validate configured model download source ('modelscope' or 'huggingface')."""
    cleaned = str(source or DEFAULT_MODEL_SOURCE).strip().lower()
    if not cleaned:
        return DEFAULT_MODEL_SOURCE
    normalized = _SUPPORTED_MODEL_SOURCES.get(cleaned)
    if not normalized:
        raise ValueError(
            f"Unsupported modelSource {source!r}. Expected 'modelscope' or 'huggingface'."
        )
    return normalized


def _worker_resolveModelsDir(raw_dir: str, default_dir: str, config_dir: str | None = None) -> str:
    cleaned = str(raw_dir or "").strip()
    if not cleaned:
        return os.path.realpath(default_dir)
    if os.path.isabs(cleaned):
        return os.path.realpath(cleaned)
    base = config_dir or os.path.dirname(_DEFAULT_CONFIG_PATH)
    return os.path.realpath(os.path.join(base, cleaned))


def worker_ApplyConfig(
    cfg: dict,
    config_dir: str | None = None,
    default_models_dir: str | None = None,
) -> dict:
    """Apply loaded config.json fields to worker globals and return normalized settings."""
    global WORKER_HOST, WORKER_PORT, HARDWARE_MODE, MODEL_SOURCE
    global DEFAULT_VOICE, DEFAULT_TTS_MODEL_PATH, DEFAULT_TTS_MODEL_REPO, PIPER_BIN, DEFAULT_ASR_MODEL
    global ASR_MODELS_DIR, TTS_MODELS_DIR
    global _ACTIVE_DEVICE, _ACTIVE_DEVICES

    asr_cfg = cfg.get("asr") if isinstance(cfg.get("asr"), dict) else {}
    tts_cfg = cfg.get("tts") if isinstance(cfg.get("tts"), dict) else {}

    base_models_dir = default_models_dir
    if not base_models_dir and getattr(sys, "frozen", False):
        base_models_dir = os.path.join(os.path.dirname(os.path.realpath(sys.executable)), "models")
    if base_models_dir:
        default_tts_dir = os.path.realpath(base_models_dir)
        default_asr_dir = os.path.realpath(os.path.join(default_tts_dir, "asr"))
    else:
        default_asr_dir = DEFAULT_ASR_MODELS_DIR
        default_tts_dir = DEFAULT_TTS_MODELS_DIR

    WORKER_HOST = str(cfg.get("aiWorkerHost", "127.0.0.1"))
    WORKER_PORT = int(cfg.get("aiWorkerPort", 27322))
    HARDWARE_MODE = str(cfg.get("hardwareMode", "auto")).lower()
    MODEL_SOURCE = worker_NormalizeModelSource(cfg.get("modelSource", DEFAULT_MODEL_SOURCE))
    DEFAULT_VOICE = str(tts_cfg.get("voice", "zh_CN-huayan-medium"))
    DEFAULT_TTS_MODEL_PATH = str(tts_cfg.get("modelPath", ""))
    DEFAULT_TTS_MODEL_REPO = str(tts_cfg.get("modelRepo", "Trelis/piper-zh-cn-huayan-medium")).strip()
    PIPER_BIN = str(tts_cfg.get("piperBin", "piper"))
    DEFAULT_ASR_MODEL = str(asr_cfg.get("model", "iic/SenseVoiceSmall"))
    ASR_MODELS_DIR = _worker_resolveModelsDir(asr_cfg.get("modelsDir", ""), default_asr_dir, config_dir)
    TTS_MODELS_DIR = _worker_resolveModelsDir(tts_cfg.get("modelsDir", ""), default_tts_dir, config_dir)
    _ACTIVE_DEVICES = hardware_SelectDevices(HARDWARE_MODE, _AVAILABLE_DEVICES)
    _ACTIVE_DEVICE = _ACTIVE_DEVICES[0]

    return {
        "host": WORKER_HOST,
        "port": WORKER_PORT,
        "hardware_mode": HARDWARE_MODE,
        "model_source": MODEL_SOURCE,
        "voice": DEFAULT_VOICE,
        "asr_model": DEFAULT_ASR_MODEL,
        "asr_models_dir": ASR_MODELS_DIR,
        "tts_model_repo": DEFAULT_TTS_MODEL_REPO,
        "tts_models_dir": TTS_MODELS_DIR,
        "selected_device": _ACTIVE_DEVICE,
        "selected_devices": _ACTIVE_DEVICES,
    }


def worker_log(level: str, message: str) -> None:
    """Write one operational log line with a supported level prefix."""
    normalized_level = str(level).upper()
    if normalized_level not in {"DEBUG", "INFO", "WARN", "ERROR"}:
        raise ValueError(f"Unsupported log level: {level}")
    ts = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    stream = sys.stderr if normalized_level == "ERROR" else sys.stdout
    print(f"{ts} [{normalized_level}] {message}", file=stream, flush=True)


def _worker_ensureWithinDir(base_dir: str, target_path: str, label: str = "path") -> str:
    """Resolve target_path and verify it resides strictly inside base_dir."""
    base_real = os.path.realpath(base_dir)
    target_real = os.path.realpath(target_path)
    if not target_real.startswith(base_real + os.sep):
        raise ValueError(f"Invalid {label}: path escapes base directory")
    return target_real


def _worker_safeModelSubdir(model_name: str) -> str:
    cleaned = re.sub(r"[^A-Za-z0-9_.-]+", "__", str(model_name or "").strip()).strip("._")
    if not cleaned:
        raise ValueError(f"Invalid model name: {model_name!r}")
    return cleaned


def _worker_downloadRepo(repo_id: str, local_dir: str, model_source: str, base_dir: str) -> str:
    source = worker_NormalizeModelSource(model_source)
    safe_dir = _worker_ensureWithinDir(base_dir, local_dir, "model download directory")
    os.makedirs(safe_dir, exist_ok=True)
    worker_log("INFO", f"Downloading model '{repo_id}' from {source} -> {safe_dir}")
    if source == "modelscope":
        from modelscope import snapshot_download  # type: ignore

        return str(snapshot_download(repo_id, local_dir=safe_dir))
    from huggingface_hub import snapshot_download  # type: ignore

    return str(snapshot_download(repo_id=repo_id, local_dir=safe_dir))


def _worker_isValidAsrDir(local_dir: str, asr_root: str) -> bool:
    """Return True when local_dir resides inside asr_root and has config.yaml plus a weight file."""
    safe_dir = _worker_ensureWithinDir(asr_root, local_dir, "ASR model directory")
    if not os.path.isdir(safe_dir):
        return False
    config_path = _worker_ensureWithinDir(safe_dir, os.path.join(safe_dir, "config.yaml"), "ASR config")
    if not os.path.isfile(config_path):
        return False
    weight_exts = (".pt", ".pth", ".onnx", ".bin", ".safetensors")
    with os.scandir(safe_dir) as entries:
        return any(e.is_file() and e.name.lower().endswith(weight_exts) for e in entries)


def worker_EnsureAsrModel(
    model_name: str,
    model_source: str | None = None,
    models_dir: str | None = None,
) -> str:
    """Return local FunASR model directory, downloading from configured source when missing or incomplete."""
    name = str(model_name or DEFAULT_ASR_MODEL).strip()
    asr_root = os.path.realpath(models_dir or ASR_MODELS_DIR)
    local_dir = _worker_ensureWithinDir(
        asr_root,
        os.path.join(asr_root, _worker_safeModelSubdir(name)),
        "ASR model path",
    )

    if _worker_isValidAsrDir(local_dir, asr_root):
        return local_dir

    source = worker_NormalizeModelSource(model_source if model_source is not None else MODEL_SOURCE)
    return _worker_downloadRepo(name, local_dir, source, asr_root)


def worker_EnsureTtsModel(
    voice: str,
    model_path: str = "",
    model_source: str | None = None,
    models_dir: str | None = None,
    model_repo: str = "",
) -> str:
    """Return local Piper TTS .onnx path, downloading from configured source when missing and repo is set."""
    safe_voice = worker_validateVoice(voice)
    explicit_path = str(model_path or "").strip()
    if explicit_path and os.path.exists(explicit_path):
        return explicit_path

    base_dir = os.path.realpath(models_dir or TTS_MODELS_DIR)
    os.makedirs(base_dir, exist_ok=True)
    model_file = f"{safe_voice}.onnx"
    candidate = _worker_ensureWithinDir(base_dir, os.path.join(base_dir, model_file), "voice model path")
    if os.path.exists(candidate):
        return candidate

    repo = str(model_repo or DEFAULT_TTS_MODEL_REPO).strip()
    if repo:
        source = worker_NormalizeModelSource(model_source if model_source is not None else MODEL_SOURCE)
        target_dir = _worker_ensureWithinDir(
            base_dir,
            os.path.join(base_dir, "tts", _worker_safeModelSubdir(safe_voice)),
            "TTS model download directory",
        )
        if os.path.isdir(target_dir):
            for root, _dirs, files in os.walk(target_dir):
                if model_file in files:
                    return _worker_ensureWithinDir(target_dir, os.path.join(root, model_file), "TTS model file")
                for fname in files:
                    if fname.endswith(".onnx"):
                        return _worker_ensureWithinDir(target_dir, os.path.join(root, fname), "TTS model file")
        _worker_downloadRepo(repo, target_dir, source, base_dir)
        safe_target = _worker_ensureWithinDir(base_dir, target_dir, "TTS model download directory")
        for root, _dirs, files in os.walk(safe_target):
            if model_file in files:
                return _worker_ensureWithinDir(safe_target, os.path.join(root, model_file), "TTS model file")
            for fname in files:
                if fname.endswith(".onnx"):
                    return _worker_ensureWithinDir(safe_target, os.path.join(root, fname), "TTS model file")

    raise FileNotFoundError(
        f"Piper voice model not found for voice '{safe_voice}'. "
        f"Set tts.modelPath or tts.modelRepo in config.json, or place {model_file} in {base_dir}."
    )


def worker_getAsrModel(model_name: str, device: str):
    """Lazily load (and auto-download if missing) a FunASR model on a safe runtime device."""
    runtime_device = hardware_ResolveFunAsrDevice(device, _HW_DETAILS)
    cache_key = f"{model_name}@{runtime_device}"
    if cache_key in _ASR_CACHE:
        return _ASR_CACHE[cache_key]

    with _ASR_LOCK:
        if cache_key in _ASR_CACHE:
            return _ASR_CACHE[cache_key]

        local_model_dir = worker_EnsureAsrModel(model_name, MODEL_SOURCE, ASR_MODELS_DIR)
        from funasr import AutoModel  # type: ignore

        worker_log(
            "INFO",
            f"Loading FunASR model {model_name} from {local_model_dir} (requested={device}, "
            f"runtime={runtime_device}, source={MODEL_SOURCE}, npu={_HW_DETAILS['npu_backends']}, "
            f"gpu={_HW_DETAILS['gpu_backends']})",
        )
        hub = "ms" if MODEL_SOURCE == "modelscope" else "hf"
        model = AutoModel(model=local_model_dir, device=runtime_device, disable_update=True, hub=hub)
        _ASR_CACHE[cache_key] = model
        return model


def worker_PreloadModels(device: str | None = None) -> dict[str, str]:
    """Preload FunASR and TTS models into default model directory on worker startup."""
    target_device = device or _ACTIVE_DEVICE
    status = {"asr": "skipped", "tts": "skipped"}

    try:
        worker_getAsrModel(DEFAULT_ASR_MODEL, target_device)
        status["asr"] = "ready"
        worker_log("INFO", f"ASR model ready: {DEFAULT_ASR_MODEL} (source={MODEL_SOURCE})")
    except Exception as exc:
        status["asr"] = f"error: {exc}"
        worker_log("ERROR", f"Failed to preload ASR model '{DEFAULT_ASR_MODEL}': {exc}")

    try:
        tts_path = worker_EnsureTtsModel(
            voice=DEFAULT_VOICE,
            model_path=DEFAULT_TTS_MODEL_PATH,
            model_source=MODEL_SOURCE,
            models_dir=TTS_MODELS_DIR,
            model_repo=DEFAULT_TTS_MODEL_REPO,
        )
        status["tts"] = "ready"
        worker_log("INFO", f"TTS model ready: {tts_path}")
    except Exception as exc:
        status["tts"] = f"error: {exc}"
        worker_log("WARN", f"TTS model not ready on startup for voice '{DEFAULT_VOICE}': {exc}")

    return status


def worker_TranscribeWav(wav_bytes: bytes, language: str, model_name: str, preferred_hw: str) -> dict:
    """Transcribe 16 kHz mono WAV audio using FunASR."""
    device, fallback = hardware_SelectDevice(preferred_hw, _AVAILABLE_DEVICES)
    if fallback:
        worker_log("WARN", f"Requested hardware '{preferred_hw}' unavailable; using '{device}'")

    with tempfile.NamedTemporaryFile(suffix=".wav", delete=False) as tmp:
        tmp.write(wav_bytes)
        tmp_path = tmp.name

    try:
        model = worker_getAsrModel(model_name or DEFAULT_ASR_MODEL, device)
        lang_arg = language if language in ("zh", "en", "ja") else "auto"
        res = model.generate(input=tmp_path, language=lang_arg, use_itn=True)
        text = ""
        if isinstance(res, list) and res:
            raw = res[0].get("text", "") if isinstance(res[0], dict) else str(res[0])
            text = str(raw).strip()
        return {"text": text, "language": lang_arg, "device": device}
    finally:
        if os.path.exists(tmp_path):
            os.remove(tmp_path)


_VOICE_NAME_RE = re.compile(r"^[A-Za-z0-9_-]{1,64}$")


def worker_validateVoice(voice: str) -> str:
    """Validate voice name against a strict allowlist to prevent path traversal and header splitting."""
    cleaned = str(voice or "").strip()
    if not _VOICE_NAME_RE.fullmatch(cleaned):
        raise ValueError(f"Invalid voice name: {cleaned!r}")
    return cleaned


def worker_SynthesizePiper(text: str, voice: str, language: str, sample_rate: int) -> tuple[bytes, int, str]:
    """Synthesize speech with local Piper TTS CLI and return WAV bytes."""
    safe_voice = worker_validateVoice(voice)
    model_path = worker_EnsureTtsModel(
        voice=safe_voice,
        model_path=DEFAULT_TTS_MODEL_PATH,
        model_source=MODEL_SOURCE,
        models_dir=TTS_MODELS_DIR,
        model_repo=DEFAULT_TTS_MODEL_REPO,
    )

    piper_exec = shutil.which(PIPER_BIN) or PIPER_BIN
    with tempfile.NamedTemporaryFile(suffix=".wav", delete=False) as tmp:
        out_path = tmp.name

    try:
        piper_env = os.environ.copy()
        piper_env["PYTHONUTF8"] = "1"
        piper_env["PYTHONIOENCODING"] = "utf-8"
        proc = subprocess.run(
            [piper_exec, "--model", model_path, "--output_file", out_path],
            input=text.encode("utf-8"),
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            env=piper_env,
            check=False,
        )
        if proc.returncode != 0:
            raise RuntimeError(f"Piper failed ({proc.returncode}): {proc.stderr.decode('utf-8', 'ignore')[-400:]}")
        with open(out_path, "rb") as fh:
            return fh.read(), sample_rate, safe_voice
    finally:
        if os.path.exists(out_path):
            os.remove(out_path)


class WorkerHandler(BaseHTTPRequestHandler):
    def _safe_header_value(self, value: str, fallback: str = "") -> str:
        cleaned = str(value).replace("\r", "").replace("\n", "")
        cleaned = re.sub(r"[^\x20-\x7E]", "", cleaned).strip()
        cleaned = cleaned[:64]
        return cleaned or fallback

    def _send_json(self, status: int, body: dict) -> None:
        raw = json.dumps(body, ensure_ascii=False).encode("utf-8")
        try:
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(raw)))
            self.end_headers()
            self.wfile.write(raw)
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
            worker_log("WARN", f"Client disconnected while sending JSON response (status={status})")

    def _read_json(self) -> dict:
        length = int(self.headers.get("Content-Length", "0"))
        raw = self.rfile.read(length) if length > 0 else b"{}"
        return json.loads(raw.decode("utf-8"))

    def do_GET(self) -> None:  # noqa: N802
        if self.path == "/health":
            self._send_json(
                200,
                {
                    "status": "ok",
                    "service": "lzvoxd-ai-worker",
                    "available_devices": _AVAILABLE_DEVICES,
                    "npu_backends": _HW_DETAILS["npu_backends"],
                    "gpu_backends": _HW_DETAILS["gpu_backends"],
                    "selected_device": _ACTIVE_DEVICE,
                    "selected_devices": _ACTIVE_DEVICES,
                    "funasr_runtime": hardware_ResolveFunAsrDevice(_ACTIVE_DEVICE, _HW_DETAILS),
                    "default_voice": DEFAULT_VOICE,
                    "languages": ["zh", "en", "ja"],
                },
            )
            return
        self._send_json(404, {"error": "Not found"})

    def do_POST(self) -> None:  # noqa: N802
        try:
            payload = self._read_json()
        except Exception as exc:
            self._send_json(400, {"error": f"Invalid JSON: {exc}"})
            return

        if self.path == "/asr":
            try:
                wav_bytes = base64.b64decode(payload.get("audio_b64", ""))
                result = worker_TranscribeWav(
                    wav_bytes=wav_bytes,
                    language=str(payload.get("language", "auto")),
                    model_name=str(payload.get("model", DEFAULT_ASR_MODEL)),
                    preferred_hw=str(payload.get("hardware_mode", HARDWARE_MODE)),
                )
                self._send_json(200, result)
            except Exception as exc:
                worker_log("ERROR", f"ASR error: {exc}")
                self._send_json(500, {"error": str(exc)})
            return

        if self.path == "/tts":
            try:
                text = str(payload.get("text", "")).strip()
                if not text:
                    self._send_json(400, {"error": "Missing text"})
                    return
                audio, sr, voice = worker_SynthesizePiper(
                    text=text,
                    voice=str(payload.get("voice", DEFAULT_VOICE)),
                    language=str(payload.get("language", "zh")),
                    sample_rate=int(payload.get("sample_rate", 24000)),
                )
                safe_header_voice = self._safe_header_value(
                    re.sub(r"[^A-Za-z0-9_-]", "", str(voice)),
                    fallback=DEFAULT_VOICE,
                )
                try:
                    self.send_response(200)
                    self.send_header("Content-Type", "audio/wav")
                    self.send_header("Content-Length", str(len(audio)))
                    self.send_header("X-Sample-Rate", str(int(sr)))
                    self.send_header("X-Voice", safe_header_voice)
                    self.end_headers()
                    self.wfile.write(audio)
                except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
                    worker_log("WARN", "Client disconnected while sending TTS audio response")
            except ValueError as exc:
                self._send_json(400, {"error": str(exc)})
            except Exception as exc:
                worker_log("ERROR", f"TTS error: {exc}")
                self._send_json(500, {"error": str(exc)})
            return

        self._send_json(404, {"error": "Not found"})

    def log_message(self, fmt: str, *args) -> None:
        worker_log("INFO", f"{self.address_string()} {fmt % args}")


def worker_Main() -> None:
    parser = argparse.ArgumentParser(description="lzvoxd local AI worker")
    parser.add_argument("--config", default=_DEFAULT_CONFIG_PATH, help="Path to unified config.json")
    parser.add_argument("--host", default=None, help="Override worker bind host")
    parser.add_argument("--port", type=int, default=None, help="Override worker bind port")
    parser.add_argument("--models-dir", default=None, help="Override default base directory for ASR/TTS models")
    args = parser.parse_args()

    cfg = worker_LoadConfig(args.config)
    if args.host:
        cfg["aiWorkerHost"] = args.host
    if args.port is not None:
        cfg["aiWorkerPort"] = args.port
    try:
        worker_ApplyConfig(cfg, os.path.dirname(os.path.abspath(args.config)), args.models_dir)
    except (RuntimeError, ValueError) as exc:
        worker_log("ERROR", str(exc))
        sys.exit(1)

    worker_log(
        "INFO",
        f"Starting lzvoxd AI worker on http://{WORKER_HOST}:{WORKER_PORT} "
        f"(devices={_ACTIVE_DEVICES}, available={_AVAILABLE_DEVICES}, voice={DEFAULT_VOICE}, "
        f"model_source={MODEL_SOURCE}, asr_models_dir={ASR_MODELS_DIR}, tts_models_dir={TTS_MODELS_DIR})",
    )
    try:
        server = ThreadingHTTPServer((WORKER_HOST, WORKER_PORT), WorkerHandler)
    except OSError as exc:
        worker_log("ERROR", f"Failed to bind AI worker at http://{WORKER_HOST}:{WORKER_PORT}: {exc}")
        sys.exit(1)
    preload_thread = threading.Thread(target=worker_PreloadModels, name="lzvoxd-model-preload", daemon=True)
    preload_thread.start()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        worker_log("INFO", "Shutting down lzvoxd AI worker")
        server.server_close()


if __name__ == "__main__":
    worker_Main()
