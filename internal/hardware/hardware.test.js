import assert from "node:assert/strict";
import test from "node:test";

import { hardware_ParseMode, hardware_Select } from "./hardware.js";

test("hardware_ParseMode parses auto, single, and multi-device lists", () => {
  assert.deepEqual(hardware_ParseMode("auto"), { isAuto: true, requested: ["npu", "gpu", "cpu"] });
  assert.deepEqual(hardware_ParseMode("npu,gpu"), { isAuto: false, requested: ["npu", "gpu"] });
  assert.deepEqual(hardware_ParseMode("gpu, npu, gpu"), { isAuto: false, requested: ["gpu", "npu"] });
  assert.throws(() => hardware_ParseMode("tpu"), /Invalid hardware device/);
});

test("hardware_Select uses all available devices in auto mode", () => {
  const all = hardware_Select("auto", ["npu", "gpu", "cpu"]);
  assert.equal(all.selected, "npu");
  assert.deepEqual(all.devices, ["npu", "gpu", "cpu"]);

  const partial = hardware_Select("auto", ["gpu", "cpu"]);
  assert.equal(partial.selected, "gpu");
  assert.deepEqual(partial.devices, ["gpu", "cpu"]);
});

test("hardware_Select supports multi-device selection and throws when explicit device is missing", () => {
  const multi = hardware_Select("npu,gpu", ["npu", "gpu", "cpu"]);
  assert.equal(multi.selected, "npu");
  assert.deepEqual(multi.devices, ["npu", "gpu"]);

  assert.throws(() => hardware_Select("npu", ["cpu"]), /unavailable: npu/);
  assert.throws(() => hardware_Select("npu,gpu", ["gpu", "cpu"]), /unavailable: npu/);
});
