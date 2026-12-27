import assert from "node:assert/strict";
import test from "node:test";

import { PACKET_TYPE_JSON, PACKET_TYPE_OPUS, packet_DecodeBinary, packet_EncodeBinary } from "./packet.js";

test("packet_EncodeBinary and packet_DecodeBinary round-trip v1, v2, and v3", () => {
  const payload = Buffer.from([10, 20, 30, 40, 50]);
  for (const version of [1, 2, 3]) {
    const frame = packet_EncodeBinary(payload, version, PACKET_TYPE_OPUS, version === 2 ? 4321 : 0);
    const decoded = packet_DecodeBinary(frame, version);
    assert.equal(decoded.type, PACKET_TYPE_OPUS);
    assert.deepEqual(decoded.payload, payload);
    if (version === 2) assert.equal(decoded.timestamp, 4321);
  }

  const jsonFrame = packet_EncodeBinary(Buffer.from("{}"), 2, PACKET_TYPE_JSON, 99);
  const decodedJson = packet_DecodeBinary(jsonFrame, 2);
  assert.equal(decodedJson.type, PACKET_TYPE_JSON);
  assert.equal(decodedJson.timestamp, 99);
});

test("packet_DecodeBinary rejects truncated v2 and v3 packets", () => {
  assert.throws(() => packet_DecodeBinary(Buffer.alloc(4), 2), /too short/);
  assert.throws(() => packet_DecodeBinary(Buffer.alloc(2), 3), /too short/);
});
