"""Independent unit tests for pkg/ai_worker (Go-style package tests)."""

from __future__ import annotations

import os
import sys
import unittest

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

from pkg.ai_worker import (
    hardware_ResolveFunAsrDevice,
    hardware_SelectDevice,
    worker_ApplyConfig,
    worker_LoadConfig,
)


class TestAiWorkerHardware(unittest.TestCase):
    def test_select_device_priority_and_fallback(self) -> None:
        self.assertEqual(hardware_SelectDevice("auto", ["npu", "gpu", "cpu"]), ("npu", False))
        self.assertEqual(hardware_SelectDevice("auto", ["gpu", "cpu"]), ("gpu", False))
        self.assertEqual(hardware_SelectDevice("auto", ["cpu"]), ("cpu", False))
        self.assertEqual(hardware_SelectDevice("npu", ["gpu", "cpu"]), ("gpu", True))
        self.assertEqual(hardware_SelectDevice("gpu", ["cpu"]), ("cpu", True))
        self.assertEqual(hardware_SelectDevice("cpu", ["npu", "gpu", "cpu"]), ("cpu", False))

    def test_resolve_funasr_device_multi_vendor(self) -> None:
        self.assertEqual(hardware_ResolveFunAsrDevice("gpu", {"gpu_backends": ["cuda"]}), "cuda:0")
        self.assertEqual(hardware_ResolveFunAsrDevice("gpu", {"gpu_backends": ["rocm"]}), "cuda:0")
        self.assertEqual(hardware_ResolveFunAsrDevice("gpu", {"gpu_backends": ["xpu"]}), "xpu")
        self.assertEqual(hardware_ResolveFunAsrDevice("gpu", {"gpu_backends": ["openvino-gpu"]}), "cpu")
        self.assertEqual(hardware_ResolveFunAsrDevice("gpu", {"gpu_backends": ["directml"]}), "cpu")
        self.assertEqual(hardware_ResolveFunAsrDevice("npu", {"npu_backends": ["openvino-npu"]}), "cpu")


class TestAiWorkerConfig(unittest.TestCase):
    def test_load_missing_config_returns_empty_dict(self) -> None:
        self.assertEqual(worker_LoadConfig("does-not-exist-config.json"), {})

    def test_apply_config_defaults_and_overrides(self) -> None:
        applied = worker_ApplyConfig(
            {
                "aiWorkerHost": "127.0.0.1",
                "aiWorkerPort": 8123,
                "hardwareMode": "cpu",
                "tts": {"voice": "xiao_ya"},
                "asr": {"model": "iic/SenseVoiceSmall"},
            }
        )
        self.assertEqual(applied["host"], "127.0.0.1")
        self.assertEqual(applied["port"], 8123)
        self.assertEqual(applied["voice"], "xiao_ya")
        self.assertEqual(applied["selected_device"], "cpu")


if __name__ == "__main__":
    unittest.main()
