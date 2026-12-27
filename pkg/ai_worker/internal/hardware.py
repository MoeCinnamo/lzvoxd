"""Multi-vendor hardware detection and indexed device selection.

Priority order: NPU (OpenVINO) -> GPU (NVIDIA CUDA / AMD ROCm / Intel XPU / OpenVINO / DirectML) -> CPU.
Supports indexed devices such as "gpu:0", "gpu:1", "npu:0", and multi-device lists like "npu,gpu:1".
- "auto": selects the single highest-priority available device (smart fallback).
- "all": selects ALL available local devices simultaneously.
- explicit device(s): raises RuntimeError if any requested device is unavailable.
"""

from __future__ import annotations

import re
from typing import Any

HARDWARE_PRIORITY = ("npu", "gpu", "cpu")
_TOKEN_RE = re.compile(r"^(npu|gpu|cpu)(?::(\d+))?$")


def _hardware_isAvailable(requested: str, available_set: set[str]) -> bool:
    if requested in available_set:
        return True
    match = _TOKEN_RE.match(requested)
    if not match:
        return False
    kind, index = match.group(1), match.group(2)
    if index is None:
        return any(d == kind or d.startswith(f"{kind}:") for d in available_set)
    if index == "0" and kind in available_set:
        return True
    return False


def hardware_DetectDetails() -> dict[str, Any]:
    """Probe OpenVINO, PyTorch (CUDA/ROCm/XPU), and ONNX Runtime providers including indices."""
    available: list[str] = []
    gpu_backends: list[str] = []
    npu_backends: list[str] = []
    gpu_indices: list[str] = []
    npu_indices: list[str] = []

    try:
        import openvino as ov  # type: ignore

        core = ov.Core()
        ov_devices = [str(d).upper() for d in core.available_devices]
        for dev in ov_devices:
            if dev.startswith("NPU"):
                idx = dev.split(".")[1] if "." in dev else "0"
                token = f"npu:{idx}" if idx.isdigit() else "npu:0"
                if token not in npu_indices:
                    npu_indices.append(token)
                if "openvino-npu" not in npu_backends:
                    npu_backends.append("openvino-npu")
            elif dev.startswith("GPU"):
                idx = dev.split(".")[1] if "." in dev else "0"
                token = f"gpu:{idx}" if idx.isdigit() else "gpu:0"
                if token not in gpu_indices:
                    gpu_indices.append(token)
                if "openvino-gpu" not in gpu_backends:
                    gpu_backends.append("openvino-gpu")
    except Exception:
        pass

    try:
        import torch  # type: ignore

        if torch.cuda.is_available():
            backend = "rocm" if getattr(torch.version, "hip", None) else "cuda"
            if backend not in gpu_backends:
                gpu_backends.append(backend)
            for idx in range(torch.cuda.device_count()):
                token = f"gpu:{idx}"
                if token not in gpu_indices:
                    gpu_indices.append(token)
        if hasattr(torch, "xpu") and torch.xpu.is_available():
            if "xpu" not in gpu_backends:
                gpu_backends.append("xpu")
            count = torch.xpu.device_count() if hasattr(torch.xpu, "device_count") else 1
            for idx in range(count):
                token = f"gpu:{idx}"
                if token not in gpu_indices:
                    gpu_indices.append(token)
    except Exception:
        pass

    try:
        import onnxruntime as ort  # type: ignore

        providers = set(ort.get_available_providers())
        if "CUDAExecutionProvider" in providers and "cuda" not in gpu_backends:
            gpu_backends.append("ort-cuda")
        if "ROCMExecutionProvider" in providers and "rocm" not in gpu_backends:
            gpu_backends.append("ort-rocm")
        if "DmlExecutionProvider" in providers:
            gpu_backends.append("directml")
        if "OpenVINOExecutionProvider" in providers and "openvino-gpu" not in gpu_backends:
            gpu_backends.append("ort-openvino")
    except Exception:
        pass

    if npu_indices:
        available.extend(sorted(npu_indices))
    elif npu_backends:
        available.append("npu:0")

    if gpu_indices:
        available.extend(sorted(gpu_indices))
    elif gpu_backends:
        available.append("gpu:0")

    available.append("cpu")

    return {
        "available_devices": available,
        "npu_backends": npu_backends,
        "gpu_backends": gpu_backends,
    }


def hardware_DetectAvailable() -> list[str]:
    """Return ordered list of available logical device identifiers."""
    return hardware_DetectDetails()["available_devices"]


def hardware_ParseMode(preferred: str = "all") -> tuple[str, list[str]]:
    """Parse hardware mode into (mode, requested_devices) where mode is 'auto', 'all', or 'explicit'."""
    raw = (preferred or "auto").strip().lower()
    if not raw or raw == "auto":
        return "auto", list(HARDWARE_PRIORITY)
    if raw == "all":
        return "all", list(HARDWARE_PRIORITY)

    requested: list[str] = []
    for part in raw.split(","):
        item = part.strip()
        if not item:
            continue
        if not _TOKEN_RE.match(item):
            raise ValueError(
                f"Invalid hardware device '{item}'. Expected 'auto', 'all', or comma-separated list of npu[:N], gpu[:N], cpu[:N]."
            )
        if item not in requested:
            requested.append(item)

    if not requested:
        return "auto", list(HARDWARE_PRIORITY)
    return "explicit", requested


def hardware_SelectDevices(preferred: str = "all", available: list[str] | None = None) -> list[str]:
    """Select active device(s), supporting indexed tokens like 'gpu:1'."""
    avail_list = [d.strip().lower() for d in (available or hardware_DetectAvailable())]
    if not _hardware_isAvailable("cpu", set(avail_list)):
        avail_list.append("cpu")
    avail_set = set(avail_list)

    mode, requested = hardware_ParseMode(preferred)
    if mode == "all":
        ordered: list[str] = []
        for kind in HARDWARE_PRIORITY:
            for dev in avail_list:
                if (dev == kind or dev.startswith(f"{kind}:")) and dev not in ordered:
                    ordered.append(dev)
        return ordered

    if mode == "auto":
        for kind in HARDWARE_PRIORITY:
            for dev in avail_list:
                if dev == kind or dev.startswith(f"{kind}:"):
                    return [dev]
        return ["cpu"]

    missing = [d for d in requested if not _hardware_isAvailable(d, avail_set)]
    if missing:
        raise RuntimeError(
            f"Requested hardware device(s) unavailable: {', '.join(missing)} (available: {', '.join(sorted(avail_set))})"
        )
    return requested


def hardware_SelectDevice(preferred: str = "all", available: list[str] | None = None) -> tuple[str, bool]:
    """Return (primary_device, fallback). Raises RuntimeError when explicit device is unavailable."""
    avail_list = [d.strip().lower() for d in (available or hardware_DetectAvailable())]
    mode, _ = hardware_ParseMode(preferred)
    devices = hardware_SelectDevices(preferred, avail_list)
    primary = devices[0]
    fallback = mode == "auto" and not (primary == HARDWARE_PRIORITY[0] or primary.startswith(f"{HARDWARE_PRIORITY[0]}:"))
    return primary, fallback


def hardware_ResolveFunAsrDevice(selected_device: str, details: dict[str, Any] | None = None) -> str:
    """Map logical or indexed device selection (e.g. 'gpu:1') to a safe PyTorch device string."""
    info = details or hardware_DetectDetails()
    gpu_backends = set(info.get("gpu_backends", []))

    match = _TOKEN_RE.match(selected_device.strip().lower())
    if not match:
        return "cpu"
    kind, index = match.group(1), match.group(2)
    idx = index if index is not None else "0"

    if kind == "gpu":
        if "cuda" in gpu_backends or "rocm" in gpu_backends:
            return f"cuda:{idx}"
        if "xpu" in gpu_backends:
            return f"xpu:{idx}"
        return "cpu"
    return "cpu"
