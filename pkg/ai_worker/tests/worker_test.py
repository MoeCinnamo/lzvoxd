"""Black-box tests for pkg/ai_worker via its public include/ exports."""

from __future__ import annotations

import os
import sys
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout
from io import StringIO
from unittest.mock import patch

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "..")))

from pkg.ai_worker.include import (
    hardware_SelectDevices,
    worker_ApplyConfig,
    worker_LoadConfig,
    worker_SynthesizePiper,
)
from pkg.ai_worker.internal.worker import (
    WorkerHandler,
    worker_EnsureAsrModel,
    worker_EnsureTtsModel,
    worker_Main,
    worker_log,
    worker_NormalizeModelSource,
)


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

    def test_apply_config_uses_nonstandard_default_worker_port(self) -> None:
        applied = worker_ApplyConfig({"hardwareMode": "cpu"})
        self.assertEqual(applied["port"], 27322)

    def test_log_levels_use_canonical_prefixes_and_streams(self) -> None:
        stdout = StringIO()
        stderr = StringIO()
        with redirect_stdout(stdout), redirect_stderr(stderr):
            worker_log("DEBUG", "debug message")
            worker_log("INFO", "info message")
            worker_log("WARN", "warning message")
            worker_log("ERROR", "error message")

        self.assertIn("[DEBUG] debug message", stdout.getvalue())
        self.assertIn("[INFO] info message", stdout.getvalue())
        self.assertIn("[WARN] warning message", stdout.getvalue())
        self.assertNotIn("[ERROR]", stdout.getvalue())
        self.assertIn("[ERROR] error message", stderr.getvalue())

    def test_worker_bind_failure_logs_error_and_exits(self) -> None:
        stderr = StringIO()
        with (
            patch(
                "pkg.ai_worker.internal.worker.sys.argv",
                ["worker.py", "--config", "does-not-exist.json", "--host", "127.0.0.1", "--port", "27322"],
            ),
            patch(
                "pkg.ai_worker.internal.worker.ThreadingHTTPServer",
                side_effect=OSError("address already in use"),
            ),
            redirect_stdout(StringIO()),
            redirect_stderr(stderr),
        ):
            with self.assertRaises(SystemExit) as exit_context:
                worker_Main()

        self.assertEqual(exit_context.exception.code, 1)
        self.assertIn("[ERROR] Failed to bind AI worker", stderr.getvalue())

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

    def test_normalize_model_source(self) -> None:
        self.assertEqual(worker_NormalizeModelSource(None), "modelscope")
        self.assertEqual(worker_NormalizeModelSource(""), "modelscope")
        self.assertEqual(worker_NormalizeModelSource("ms"), "modelscope")
        self.assertEqual(worker_NormalizeModelSource("huggingface"), "huggingface")
        self.assertEqual(worker_NormalizeModelSource("hf"), "huggingface")
        with self.assertRaises(ValueError):
            worker_NormalizeModelSource("unknown-hub")

    def test_ensure_asr_model_uses_existing_local_dir(self) -> None:
        with tempfile.TemporaryDirectory() as tmpdir:
            local_dir = os.path.join(tmpdir, "iic__SenseVoiceSmall")
            os.makedirs(local_dir, exist_ok=True)
            with open(os.path.join(local_dir, "config.yaml"), "w", encoding="utf-8") as fh:
                fh.write("model: SenseVoiceSmall\n")
            with open(os.path.join(local_dir, "model.pt"), "wb") as fh:
                fh.write(b"stub")
            with patch("pkg.ai_worker.internal.worker._worker_downloadRepo") as mock_dl:
                resolved = worker_EnsureAsrModel("iic/SenseVoiceSmall", "modelscope", tmpdir)
                self.assertEqual(os.path.realpath(resolved), os.path.realpath(local_dir))
                mock_dl.assert_not_called()

    def test_ensure_asr_model_redownloads_incomplete_dir(self) -> None:
        with tempfile.TemporaryDirectory() as tmpdir:
            local_dir = os.path.join(tmpdir, "iic__SenseVoiceSmall")
            os.makedirs(local_dir, exist_ok=True)
            with open(os.path.join(local_dir, "partial.tmp"), "wb") as fh:
                fh.write(b"incomplete")
            with patch("pkg.ai_worker.internal.worker._worker_downloadRepo", return_value=local_dir) as mock_dl:
                resolved = worker_EnsureAsrModel("iic/SenseVoiceSmall", "modelscope", tmpdir)
                self.assertEqual(resolved, local_dir)
                mock_dl.assert_called_once()

    def test_apply_config_default_models_dir_and_explicit_override(self) -> None:
        with tempfile.TemporaryDirectory() as tmpdir:
            base = os.path.join(tmpdir, "exec_models")
            applied = worker_ApplyConfig(
                {"hardwareMode": "cpu", "asr": {}, "tts": {}},
                config_dir=tmpdir,
                default_models_dir=base,
            )
            self.assertEqual(applied["asr_models_dir"], os.path.realpath(os.path.join(base, "asr")))
            self.assertEqual(applied["tts_models_dir"], os.path.realpath(base))

            overridden = worker_ApplyConfig(
                {"hardwareMode": "cpu", "asr": {"modelsDir": "my_asr"}, "tts": {"modelsDir": "my_tts"}},
                config_dir=tmpdir,
                default_models_dir=base,
            )
            self.assertEqual(overridden["asr_models_dir"], os.path.realpath(os.path.join(tmpdir, "my_asr")))
            self.assertEqual(overridden["tts_models_dir"], os.path.realpath(os.path.join(tmpdir, "my_tts")))

    def test_apply_config_separate_asr_and_tts_models_dirs(self) -> None:
        with tempfile.TemporaryDirectory() as tmpdir:
            applied = worker_ApplyConfig(
                {
                    "hardwareMode": "cpu",
                    "asr": {"modelsDir": "custom_asr"},
                    "tts": {"modelsDir": "custom_tts"},
                },
                config_dir=tmpdir,
            )
            self.assertEqual(applied["asr_models_dir"], os.path.realpath(os.path.join(tmpdir, "custom_asr")))
            self.assertEqual(applied["tts_models_dir"], os.path.realpath(os.path.join(tmpdir, "custom_tts")))

    def test_ensure_tts_model_uses_existing_file_and_rejects_traversal(self) -> None:
        with tempfile.TemporaryDirectory() as tmpdir:
            model_file = os.path.join(tmpdir, "zh_CN-huayan-medium.onnx")
            with open(model_file, "wb") as fh:
                fh.write(b"onnx")
            resolved = worker_EnsureTtsModel(
                voice="zh_CN-huayan-medium",
                model_source="modelscope",
                models_dir=tmpdir,
            )
            self.assertEqual(os.path.realpath(resolved), os.path.realpath(model_file))
            with self.assertRaises(ValueError):
                worker_EnsureTtsModel(voice="../evil", models_dir=tmpdir)

    def test_ensure_tts_model_downloads_from_configured_repo(self) -> None:
        with tempfile.TemporaryDirectory() as tmpdir:
            def _fake_download(repo_id: str, local_dir: str, model_source: str, base_dir: str) -> str:
                self.assertEqual(repo_id, "Trelis/piper-zh-cn-huayan-medium")
                self.assertEqual(model_source, "modelscope")
                self.assertEqual(os.path.realpath(base_dir), os.path.realpath(tmpdir))
                os.makedirs(local_dir, exist_ok=True)
                with open(os.path.join(local_dir, "model.onnx"), "wb") as fh:
                    fh.write(b"onnx")
                return local_dir

            with patch("pkg.ai_worker.internal.worker._worker_downloadRepo", side_effect=_fake_download) as mock_dl:
                resolved = worker_EnsureTtsModel(
                    voice="zh_CN-huayan-medium",
                    model_source="modelscope",
                    models_dir=tmpdir,
                    model_repo="Trelis/piper-zh-cn-huayan-medium",
                )
                self.assertTrue(resolved.endswith("model.onnx"))
                self.assertTrue(os.path.exists(resolved))
                mock_dl.assert_called_once()


if __name__ == "__main__":
    unittest.main()
