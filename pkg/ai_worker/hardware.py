"""Multi-vendor hardware detection and smart fallback.

Priority order: NPU (OpenVINO) -> GPU (NVIDIA CUDA / AMD ROCm / Intel XPU / OpenVINO / DirectML) -> CPU.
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


def hardware_SelectDevice(preferred: str = "auto", available: list[str] | None = None) -> tuple[str, bool]:
    """Select the active device following NPU (OpenVINO) -> GPU -> CPU fallback."""
    avail = set(d.lower() for d in (available or hardware_DetectAvailable()))
    avail.add("cpu")

    mode = (preferred or "auto").lower()
    chain = list(HARDWARE_PRIORITY) if mode == "auto" else [mode] + [d for d in HARDWARE_PRIORITY if d != mode]
    for candidate in chain:
        if candidate in avail:
            fallback = mode != "auto" and candidate != mode
            return candidate, fallback
    return "cpu", mode != "auto"


def hardware_ResolveFunAsrDevice(selected_device: str, details: dict[str, Any] | None = None) -> str:
    """Map logical device selection to a safe PyTorch device string for FunASR.

    Never returns 'cuda:0' unless PyTorch CUDA (NVIDIA) or ROCm (AMD) is actually available.
    """
    info = details or hardware_DetectDetails()
    gpu_backends = set(info.get("gpu_backends", []))

    if selected_device == "gpu":
        if "cuda" in gpu_backends or "rocm" in gpu_backends:
            return "cuda:0"
        if "xpu" in gpu_backends:
            return "xpu"
        return "cpu"
    return "cpu"
