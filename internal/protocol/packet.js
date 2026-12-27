// packet package implements XiaoZhi WebSocket binary protocol v1, v2, and v3 framing.

export const PACKET_TYPE_OPUS = 0;
export const PACKET_TYPE_JSON = 1;

/**
 * Decodes an incoming WebSocket binary frame according to the negotiated protocol version.
 * - v1: raw Opus payload
 * - v2: uint16 version, uint16 type, uint32 reserved, uint32 timestamp, uint32 payload_size, payload
 * - v3: uint8 type, uint8 reserved, uint16 payload_size, payload
 * @param {Buffer | Uint8Array} data - Raw frame buffer.
 * @param {number} version - Protocol version (1, 2, or 3).
 * @returns {{ type: number, timestamp: number, payload: Buffer }} Decoded packet.
 */
export function packet_DecodeBinary(data, version = 1) {
  const buf = Buffer.isBuffer(data) ? data : Buffer.from(data);
  if (version === 2) {
    if (buf.length < 16) {
      throw new Error(`Binary protocol v2 packet too short: ${buf.length} bytes`);
    }
    const type = buf.readUInt16BE(2);
    const timestamp = buf.readUInt32BE(8);
    const payloadSize = buf.readUInt32BE(12);
    if (16 + payloadSize > buf.length) {
      throw new Error(`Binary protocol v2 payload truncated: expected ${payloadSize}, got ${buf.length - 16}`);
    }
    return { type, timestamp, payload: buf.subarray(16, 16 + payloadSize) };
  }
  if (version === 3) {
    if (buf.length < 4) {
      throw new Error(`Binary protocol v3 packet too short: ${buf.length} bytes`);
    }
    const type = buf.readUInt8(0);
    const payloadSize = buf.readUInt16BE(2);
    if (4 + payloadSize > buf.length) {
      throw new Error(`Binary protocol v3 payload truncated: expected ${payloadSize}, got ${buf.length - 4}`);
    }
    return { type, timestamp: 0, payload: buf.subarray(4, 4 + payloadSize) };
  }
  return { type: PACKET_TYPE_OPUS, timestamp: 0, payload: buf };
}

/**
 * Encodes a payload into a WebSocket binary frame according to the negotiated protocol version.
 * @param {Buffer | Uint8Array} payload - Opus or JSON payload bytes.
 * @param {number} version - Protocol version (1, 2, or 3).
 * @param {number} [type] - Message type (0 for Opus, 1 for JSON).
 * @param {number} [timestamp] - Timestamp in milliseconds (used by v2).
 * @returns {Buffer} Encoded binary frame.
 */
export function packet_EncodeBinary(payload, version = 1, type = PACKET_TYPE_OPUS, timestamp = 0) {
  const body = Buffer.isBuffer(payload) ? payload : Buffer.from(payload);
  if (version === 2) {
    const header = Buffer.allocUnsafe(16);
    header.writeUInt16BE(2, 0);
    header.writeUInt16BE(type, 2);
    header.writeUInt32BE(0, 4);
    header.writeUInt32BE(timestamp >>> 0, 8);
    header.writeUInt32BE(body.length, 12);
    return Buffer.concat([header, body]);
  }
  if (version === 3) {
    const header = Buffer.allocUnsafe(4);
    header.writeUInt8(type & 0xff, 0);
    header.writeUInt8(0, 1);
    header.writeUInt16BE(body.length, 2);
    return Buffer.concat([header, body]);
  }
  return body;
}
