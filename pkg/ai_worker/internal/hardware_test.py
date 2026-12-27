"""White-box unit tests for pkg/ai_worker/internal/hardware.py."""

from __future__ import annotations

import os
import sys
import unittest

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "..")))

from pkg.ai_worker.internal.hardware import (
    hardware_ResolveFunAsrDevice,
    hardware_SelectDevice,
)


class TestAiWorkerHardwareWhiteBox(unittest.TestCase):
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


if __name__ == "__main__":
    unittest.main()
