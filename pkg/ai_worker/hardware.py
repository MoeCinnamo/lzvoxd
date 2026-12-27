"""OpenVINO-first hardware detection and smart fallback (NPU -> GPU -> CPU)."""

from __future__ import annotations

PRIORITY = ("npu", "gpu", "cpu")


def detect_available_devices() -> list[str]:
    """Detect available compute devices using OpenVINO when installed."""
    devices: list[str] = []
    try:
        import openvino as ov  # type: ignore

        core = ov.Core()
        ov_devices = [str(d).upper() for d in core.available_devices]
        if any("NPU" in d for d in ov_devices):
            devices.append("npu")
        if any("GPU" in d for d in ov_devices):
            devices.append("gpu")
    except Exception:
        pass

    if "cpu" not in devices:
        devices.append("cpu")
    return devices


def select_device(preferred: str = "auto", available: list[str] | None = None) -> tuple[str, bool]:
    """Select the active device following NPU (OpenVINO) -> GPU -> CPU fallback."""
    avail = set(d.lower() for d in (available or detect_available_devices()))
    avail.add("cpu")

    mode = (preferred or "auto").lower()
    chain = list(PRIORITY) if mode == "auto" else [mode] + [d for d in PRIORITY if d != mode]
    for candidate in chain:
        if candidate in avail:
            fallback = mode != "auto" and candidate != mode
            return candidate, fallback
    return "cpu", mode != "auto"
