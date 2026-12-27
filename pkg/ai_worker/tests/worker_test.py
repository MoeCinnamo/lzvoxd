"""Black-box tests for pkg/ai_worker via its public include/ exports."""

from __future__ import annotations

import os
import sys
import unittest

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "..")))

from pkg.ai_worker.include import (
    hardware_SelectDevices,
    worker_ApplyConfig,
    worker_LoadConfig,
    worker_SynthesizePiper,
)
from pkg.ai_worker.internal.worker import WorkerHandler


class TestAiWorkerBlackBox(unittest.TestCase):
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
        self.assertEqual(applied["selected_devices"], ["cpu"])

    def test_public_explicit_unavailable_device_raises(self) -> None:
        with self.assertRaises(RuntimeError):
            hardware_SelectDevices("npu", ["cpu"])

    def test_synthesize_rejects_path_traversal_and_header_injection(self) -> None:
        with self.assertRaises(ValueError):
            worker_SynthesizePiper("hello", "../secret", "en", 24000)
        with self.assertRaises(ValueError):
            worker_SynthesizePiper("hello", "xiao_ya\r\nX-Injected: 1", "zh", 24000)

    def test_send_json_ignores_client_disconnect(self) -> None:
        class _DisconnectedWriter:
            def write(self, _data: bytes) -> None:
                raise ConnectionAbortedError("client aborted")

        handler = object.__new__(WorkerHandler)
        handler.send_response = lambda _code: None
        handler.send_header = lambda _k, _v: None
        handler.end_headers = lambda: None
        handler.wfile = _DisconnectedWriter()
        handler._send_json(500, {"error": "boom"})


if __name__ == "__main__":
    unittest.main()
