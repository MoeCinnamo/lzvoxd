import assert from "node:assert/strict";
import test from "node:test";

import { hardware_Select } from "./hardware.js";

test("hardware_Select follows NPU -> GPU -> CPU priority and fallback", () => {
  const autoNpu = hardware_Select("auto", ["npu", "gpu", "cpu"]);
  assert.equal(autoNpu.selected, "npu");
  assert.equal(autoNpu.fallback, false);

  const autoGpu = hardware_Select("auto", ["gpu", "cpu"]);
  assert.equal(autoGpu.selected, "gpu");
  assert.equal(autoGpu.fallback, true);

  const forcedNpu = hardware_Select("npu", ["cpu"]);
  assert.equal(forcedNpu.selected, "cpu");
  assert.equal(forcedNpu.fallback, true);

  const forcedCpu = hardware_Select("cpu", ["npu", "gpu", "cpu"]);
  assert.equal(forcedCpu.selected, "cpu");
  assert.equal(forcedCpu.fallback, false);
});
