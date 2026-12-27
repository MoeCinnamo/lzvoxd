"""Multi-vendor hardware detection and device selection.

Priority order: NPU (OpenVINO) -> GPU (NVIDIA CUDA / AMD ROCm / Intel XPU / OpenVINO / DirectML) -> CPU.
- "auto": selects the highest-priority available device (smart fallback).
- "all": selects ALL available local devices simultaneously.
- explicit device(s) (e.g. "npu" or "npu,gpu"): raises RuntimeError if any requested device is unavailable.
"""

from __future__ import annotations

from typing import Any

HARDWARE_PRIORITY = ("npu", "gpu", "cpu")


def hardware_DetectDetails() -> dict[str, Any]:
    """Probe OpenVINO, PyTorch (CUDA/ROCm/XPU), and ONNX Runtime providers."""
    available: list[str] = []
    gpu_backends: list[str] = []
    npu_backends: list[str] = []

    try:
        import openvino as ov  # type: ignore

        core = ov.Core()
        ov_devices = [str(d).upper() for d in core.available_devices]
        if any("NPU" in d for d in ov_devices):
            npu_backends.append("openvino-npu")
        if any("GPU" in d for d in ov_devices):
            gpu_backends.append("openvino-gpu")
    except Exception:
        pass

    try:
        import torch  # type: ignore

        if torch.cuda.is_available():
            if getattr(torch.version, "hip", None):
                gpu_backends.append("rocm")
            else:
                gpu_backends.append("cuda")
        if hasattr(torch, "xpu") and torch.xpu.is_available():
            gpu_backends.append("xpu")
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

    if npu_backends:
        available.append("npu")
    if gpu_backends:
        available.append("gpu")
    available.append("cpu")

    return {
        "available_devices": available,
        "npu_backends": npu_backends,
        "gpu_backends": gpu_backends,
    }


def hardware_DetectAvailable() -> list[str]:
    """Return ordered list of available logical device classes."""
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
        if item not in HARDWARE_PRIORITY:
            raise ValueError(
                f"Invalid hardware device '{item}'. Expected 'auto', 'all', or comma-separated list of {list(HARDWARE_PRIORITY)}."
            )
        if item not in requested:
            requested.append(item)

    if not requested:
        return "auto", list(HARDWARE_PRIORITY)
    return "explicit", requested


def hardware_SelectDevices(preferred: str = "all", available: list[str] | None = None) -> list[str]:
    """Select active device(s).

    - "auto": returns single highest-priority available device (NPU -> GPU -> CPU).
    - "all": returns all available local devices ordered NPU -> GPU -> CPU.
    - explicit (single or comma-separated): raises RuntimeError if any requested device is missing.
    """
    avail = set(d.lower() for d in (available or hardware_DetectAvailable()))
    avail.add("cpu")

    mode, requested = hardware_ParseMode(preferred)
    if mode == "all":
        return [d for d in HARDWARE_PRIORITY if d in avail]
    if mode == "auto":
        for d in HARDWARE_PRIORITY:
            if d in avail:
                return [d]
        return ["cpu"]

    missing = [d for d in requested if d not in avail]
    if missing:
        raise RuntimeError(
            f"Requested hardware device(s) unavailable: {', '.join(missing)} (available: {', '.join(sorted(avail))})"
        )
    return requested


def hardware_SelectDevice(preferred: str = "all", available: list[str] | None = None) -> tuple[str, bool]:
    """Return (primary_device, fallback). Raises RuntimeError when explicit device is unavailable."""
    avail = set(d.lower() for d in (available or hardware_DetectAvailable()))
    avail.add("cpu")
    mode, _ = hardware_ParseMode(preferred)
    devices = hardware_SelectDevices(preferred, list(avail))
    fallback = mode == "auto" and devices[0] != HARDWARE_PRIORITY[0]
    return devices[0], fallback


def hardware_ResolveFunAsrDevice(selected_device: str, details: dict[str, Any] | None = None) -> str:
    """Map logical device selection to a safe PyTorch device string for FunASR."""
    info = details or hardware_DetectDetails()
    gpu_backends = set(info.get("gpu_backends", []))

    if selected_device == "gpu":
        if "cuda" in gpu_backends or "rocm" in gpu_backends:
            return "cuda:0"
        if "xpu" in gpu_backends:
            return "xpu"
        return "cpu"
    return "cpu"
