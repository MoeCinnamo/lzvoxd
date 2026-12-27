import { spawn } from "node:child_process";

/**
 * Runs an ffmpeg command with piped stdin and collects stdout/stderr.
 * [musl-compat] Uses ffmpeg subprocess instead of native libopus C++ addons.
 * @param {string} ffmpegPath - Path or binary name for ffmpeg.
 * @param {string[]} args - Arguments passed to ffmpeg.
 * @param {Buffer} input - Stdin payload.
 * @returns {Promise<Buffer>} Stdout bytes.
 */
function audio_runFfmpeg(ffmpegPath, args, input) {
  return new Promise((resolve, reject) => {
    const proc = spawn(ffmpegPath, args, { stdio: ["pipe", "pipe", "pipe"] });
    const outChunks = [];
    const errChunks = [];

    proc.stdout.on("data", (chunk) => outChunks.push(chunk));
    proc.stderr.on("data", (chunk) => errChunks.push(chunk));
    proc.on("error", (err) => reject(new Error(`Failed to spawn ffmpeg (${ffmpegPath}): ${err.message}`)));
    proc.on("close", (code) => {
      if (code !== 0) {
        const stderr = Buffer.concat(errChunks).toString("utf8").trim();
        reject(new Error(`ffmpeg exited with code ${code}: ${stderr.slice(0, 300)}`));
        return;
      }
      resolve(Buffer.concat(outChunks));
    });

    if (input && input.length > 0) {
      proc.stdin.write(input);
    }
    proc.stdin.end();
  });
}

/**
 * Parses an Ogg stream and returns raw Opus audio packets, skipping OpusHead/OpusTags headers.
 * @param {Buffer} oggBuffer - Ogg container bytes produced by ffmpeg.
 * @returns {Buffer[]} Raw Opus packets suitable for XiaoZhi WebSocket binary frames.
 */
export function audio_ExtractOggOpusPackets(oggBuffer) {
  const packets = [];
  let offset = 0;
  let current = [];

  while (offset + 27 <= oggBuffer.length) {
    if (oggBuffer.toString("ascii", offset, offset + 4) !== "OggS") {
      break;
    }
    const segCount = oggBuffer.readUInt8(offset + 26);
    const tableStart = offset + 27;
    const dataStart = tableStart + segCount;
    if (dataStart > oggBuffer.length) break;

    let pos = dataStart;
    for (let i = 0; i < segCount; i += 1) {
      const segLen = oggBuffer.readUInt8(tableStart + i);
      current.push(oggBuffer.subarray(pos, pos + segLen));
      pos += segLen;
      if (segLen < 255) {
        const packet = Buffer.concat(current);
        current = [];
        const sig = packet.subarray(0, 8).toString("ascii");
        if (sig !== "OpusHead" && sig !== "OpusTags" && packet.length > 0) {
          packets.push(packet);
        }
      }
    }
    offset = pos;
  }

  return packets;
}

/**
 * Encodes PCM/WAV audio bytes into XiaoZhi raw Opus frames using ffmpeg.
 * @param {Buffer} wavOrPcm - WAV audio bytes returned by local TTS.
 * @param {object} options - Transcoding options.
 * @param {string} [options.ffmpegPath="ffmpeg"] - ffmpeg executable path.
 * @param {number} [options.sampleRate=24000] - Target sample rate (Hz).
 * @param {number} [options.frameDurationMs=60] - Opus frame duration in milliseconds.
 * @param {string} [options.inputFormat="wav"] - Input container ("wav" or "s16le").
 * @returns {Promise<Buffer[]>} Raw Opus packets.
 */
export async function audio_EncodeOpusFrames(wavOrPcm, options = {}) {
  const ffmpegPath = options.ffmpegPath || "ffmpeg";
  const sampleRate = options.sampleRate || 24000;
  const frameDurationMs = options.frameDurationMs || 60;
  const inputFormat = options.inputFormat || "wav";

  const args = ["-hide_banner", "-loglevel", "error"];
  if (inputFormat === "s16le") {
    args.push("-f", "s16le", "-ar", String(sampleRate), "-ac", "1");
  }
  args.push(
    "-i", "pipe:0",
    "-ac", "1",
    "-ar", String(sampleRate),
    "-c:a", "libopus",
    "-application", "voip",
    "-frame_duration", String(frameDurationMs),
    "-b:a", "32k",
    "-f", "ogg",
    "pipe:1"
  );

  const ogg = await audio_runFfmpeg(ffmpegPath, args, wavOrPcm);
  return audio_ExtractOggOpusPackets(ogg);
}

/**
 * Wraps raw Opus frames in a minimal Ogg/Opus container so ffmpeg can decode them to WAV.
 * @param {Buffer[]} frames - Array of raw Opus packets.
 * @param {number} [sampleRate=16000] - Input sample rate in Hz.
 * @param {number} [frameDurationMs=60] - Frame duration in ms.
 * @returns {Buffer} Ogg/Opus bytes.
 */
export function audio_WrapOpusFramesToOgg(frames, sampleRate = 16000, frameDurationMs = 60) {
  const pages = [];
  let pageSeq = 0;
  const serial = 0x585a4931;
  const samplesPerFrame = Math.round((48000 * frameDurationMs) / 1000);
  let granule = 0n;

  function makePage(headerType, payload, granulePos) {
    const segs = [];
    let remaining = payload.length;
    while (remaining >= 255) {
      segs.push(255);
      remaining -= 255;
    }
    segs.push(remaining);

    const header = Buffer.alloc(27 + segs.length);
    header.write("OggS", 0, "ascii");
    header.writeUInt8(0, 4);
    header.writeUInt8(headerType, 5);
    header.writeBigInt64LE(granulePos, 6);
    header.writeUInt32LE(serial, 14);
    header.writeUInt32LE(pageSeq++, 18);
    header.writeUInt32LE(0, 22);
    header.writeUInt8(segs.length, 26);
    for (let i = 0; i < segs.length; i += 1) {
      header.writeUInt8(segs[i], 27 + i);
    }

    const page = Buffer.concat([header, payload]);
    let crc = 0;
    for (let i = 0; i < page.length; i += 1) {
      crc ^= page[i] << 24;
      for (let b = 0; b < 8; b += 1) {
        crc = crc & 0x80000000 ? ((crc << 1) ^ 0x04c11db7) >>> 0 : (crc << 1) >>> 0;
      }
    }
    page.writeUInt32LE(crc >>> 0, 22);
    pages.push(page);
  }

  const opusHead = Buffer.alloc(19);
  opusHead.write("OpusHead", 0, "ascii");
  opusHead.writeUInt8(1, 8);
  opusHead.writeUInt8(1, 9);
  opusHead.writeUInt16LE(0, 10);
  opusHead.writeUInt32LE(sampleRate, 12);
  opusHead.writeInt16LE(0, 16);
  opusHead.writeUInt8(0, 18);
  makePage(0x02, opusHead, 0n);

  const vendor = Buffer.from("lzvoxd", "utf8");
  const cleanTags = Buffer.alloc(16 + vendor.length);
  cleanTags.write("OpusTags", 0, "ascii");
  cleanTags.writeUInt32LE(vendor.length, 8);
  vendor.copy(cleanTags, 12);
  cleanTags.writeUInt32LE(0, 12 + vendor.length);
  makePage(0x00, cleanTags, 0n);

  for (let i = 0; i < frames.length; i += 1) {
    granule += BigInt(samplesPerFrame);
    const flags = i === frames.length - 1 ? 0x04 : 0x00;
    makePage(flags, frames[i], granule);
  }

  return Buffer.concat(pages);
}

/**
 * Decodes raw Opus frames into 16 kHz mono WAV bytes using ffmpeg for FunASR input.
 * @param {Buffer[]} frames - Raw Opus packets received from the device.
 * @param {object} options - Decode options.
 * @param {string} [options.ffmpegPath="ffmpeg"] - ffmpeg executable path.
 * @param {number} [options.inputSampleRate=16000] - Input sample rate.
 * @param {number} [options.frameDurationMs=60] - Frame duration in ms.
 * @returns {Promise<Buffer>} 16-bit mono WAV bytes.
 */
export async function audio_DecodeOpusFramesToWav(frames, options = {}) {
  const ffmpegPath = options.ffmpegPath || "ffmpeg";
  const inputSampleRate = options.inputSampleRate || 16000;
  const frameDurationMs = options.frameDurationMs || 60;
  const ogg = audio_WrapOpusFramesToOgg(frames, inputSampleRate, frameDurationMs);
  const args = [
    "-hide_banner", "-loglevel", "error",
    "-f", "ogg",
    "-i", "pipe:0",
    "-ac", "1",
    "-ar", "16000",
    "-f", "wav",
    "pipe:1",
  ];
  return audio_runFfmpeg(ffmpegPath, args, ogg);
}
