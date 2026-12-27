"""pkg/ai_worker package entry re-exporting public symbols from include/."""

from .include import (
    HARDWARE_PRIORITY,
    hardware_DetectAvailable,
    hardware_DetectDetails,
    hardware_ParseMode,
    hardware_ResolveFunAsrDevice,
    hardware_SelectDevice,
    hardware_SelectDevices,
    worker_ApplyConfig,
    worker_LoadConfig,
    worker_Main,
    worker_SynthesizePiper,
    worker_TranscribeWav,
)

__all__ = [
    "HARDWARE_PRIORITY",
    "hardware_DetectAvailable",
    "hardware_DetectDetails",
    "hardware_ParseMode",
    "hardware_ResolveFunAsrDevice",
    "hardware_SelectDevice",
    "hardware_SelectDevices",
    "worker_ApplyConfig",
    "worker_LoadConfig",
    "worker_Main",
    "worker_SynthesizePiper",
    "worker_TranscribeWav",
]
