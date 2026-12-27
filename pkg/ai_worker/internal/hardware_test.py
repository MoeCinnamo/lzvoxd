"""White-box unit tests for pkg/ai_worker/internal/hardware.py."""

from __future__ import annotations

import os
import sys
import unittest

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "..")))

from pkg.ai_worker.internal.hardware import (
    hardware_ParseMode,
    hardware_ResolveFunAsrDevice,
    hardware_SelectDevice,
    hardware_SelectDevices,
)


class TestAiWorkerHardwareWhiteBox(unittest.TestCase):
    def test_auto_falls_back_to_single_best_device(self) -> None:
        self.assertEqual(hardware_SelectDevices("auto", ["npu", "gpu", "cpu"]), ["npu"])
        self.assertEqual(hardware_SelectDevices("auto", ["gpu", "cpu"]), ["gpu"])
        self.assertEqual(hardware_SelectDevice("auto", ["gpu", "cpu"]), ("gpu", True))
        self.assertEqual(hardware_SelectDevices("auto", ["cpu"]), ["cpu"])

    def test_all_selects_all_available_devices(self) -> None:
        self.assertEqual(hardware_SelectDevices("all", ["npu", "gpu", "cpu"]), ["npu", "gpu", "cpu"])
        self.assertEqual(hardware_SelectDevices("all", ["gpu", "cpu"]), ["gpu", "cpu"])
        self.assertEqual(hardware_SelectDevices("all", ["cpu"]), ["cpu"])

    def test_explicit_multi_device_and_missing_raises(self) -> None:
        self.assertEqual(hardware_SelectDevices("npu,gpu", ["npu", "gpu", "cpu"]), ["npu", "gpu"])
        self.assertEqual(hardware_SelectDevice("cpu", ["npu", "gpu", "cpu"]), ("cpu", False))
        with self.assertRaises(RuntimeError):
            hardware_SelectDevices("npu", ["gpu", "cpu"])
        with self.assertRaises(RuntimeError):
            hardware_SelectDevices("npu,gpu", ["gpu", "cpu"])
        with self.assertRaises(ValueError):
            hardware_ParseMode("tpu")

    def test_resolve_funasr_device_multi_vendor(self) -> None:
        self.assertEqual(hardware_ResolveFunAsrDevice("gpu", {"gpu_backends": ["cuda"]}), "cuda:0")
        self.assertEqual(hardware_ResolveFunAsrDevice("gpu", {"gpu_backends": ["rocm"]}), "cuda:0")
        self.assertEqual(hardware_ResolveFunAsrDevice("gpu", {"gpu_backends": ["xpu"]}), "xpu")
        self.assertEqual(hardware_ResolveFunAsrDevice("gpu", {"gpu_backends": ["openvino-gpu"]}), "cpu")
        self.assertEqual(hardware_ResolveFunAsrDevice("gpu", {"gpu_backends": ["directml"]}), "cpu")
        self.assertEqual(hardware_ResolveFunAsrDevice("npu", {"npu_backends": ["openvino-npu"]}), "cpu")


if __name__ == "__main__":
    unittest.main()
