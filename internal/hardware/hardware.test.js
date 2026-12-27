import assert from "node:assert/strict";
import test from "node:test";

import { hardware_ParseMode, hardware_Select } from "./hardware.js";

test("hardware_ParseMode parses auto, all, single, indexed, and multi-device lists", () => {
  assert.deepEqual(hardware_ParseMode("auto"), { mode: "auto", requested: ["npu", "gpu", "cpu"] });
  assert.deepEqual(hardware_ParseMode("all"), { mode: "all", requested: ["npu", "gpu", "cpu"] });
  assert.deepEqual(hardware_ParseMode("npu,gpu:1"), { mode: "explicit", requested: ["npu", "gpu:1"] });
  assert.deepEqual(hardware_ParseMode("gpu:0, npu, gpu:0"), { mode: "explicit", requested: ["gpu:0", "npu"] });
  assert.throws(() => hardware_ParseMode("tpu"), /Invalid hardware device/);
});

test("hardware_Select handles indexed multi-GPU selection and missing index errors", () => {
  const multiGpu = hardware_Select("gpu:1", ["gpu:0", "gpu:1", "cpu"]);
  assert.equal(multiGpu.selected, "gpu:1");
  assert.deepEqual(multiGpu.devices, ["gpu:1"]);

  const allMulti = hardware_Select("all", ["npu:0", "gpu:0", "gpu:1", "cpu"]);
  assert.deepEqual(allMulti.devices, ["npu:0", "gpu:0", "gpu:1", "cpu"]);

  assert.throws(() => hardware_Select("gpu:2", ["gpu:0", "gpu:1", "cpu"]), /unavailable: gpu:2/);
});

test("hardware_Select falls back in auto mode and uses all available devices in all mode", () => {
  const autoGpu = hardware_Select("auto", ["gpu", "cpu"]);
  assert.equal(autoGpu.selected, "gpu");
  assert.deepEqual(autoGpu.devices, ["gpu"]);
  assert.equal(autoGpu.fallback, true);

  const all = hardware_Select("all", ["npu", "gpu", "cpu"]);
  assert.equal(all.selected, "npu");
  assert.deepEqual(all.devices, ["npu", "gpu", "cpu"]);
  assert.equal(all.fallback, false);
});

test("hardware_Select supports multi-device selection and throws when explicit device is missing", () => {
  const multi = hardware_Select("npu,gpu", ["npu", "gpu", "cpu"]);
  assert.equal(multi.selected, "npu");
  assert.deepEqual(multi.devices, ["npu", "gpu"]);

  assert.throws(() => hardware_Select("npu", ["cpu"]), /unavailable: npu/);
  assert.throws(() => hardware_Select("npu,gpu", ["gpu", "cpu"]), /unavailable: npu/);
});
