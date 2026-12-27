import assert from "node:assert/strict";
import test from "node:test";

import { audio_ExtractOggOpusPackets, audio_WrapOpusFramesToOgg } from "./audio.js";

test("audio_WrapOpusFramesToOgg and audio_ExtractOggOpusPackets round-trip raw frames", () => {
  const input = [Buffer.from([1, 2, 3, 4]), Buffer.from([5, 6, 7, 8, 9])];
  const ogg = audio_WrapOpusFramesToOgg(input, 16000, 60);
  const extracted = audio_ExtractOggOpusPackets(ogg);
  assert.equal(extracted.length, 2);
  assert.deepEqual(extracted[0], input[0]);
  assert.deepEqual(extracted[1], input[1]);
});
