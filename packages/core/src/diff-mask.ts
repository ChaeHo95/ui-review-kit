import { deflateSync } from 'node:zlib';

export const DIFF_MASK_COLOR: [number, number, number] = [236, 72, 153];
export const DIFF_PADDING_COLOR: [number, number, number] = [245, 158, 11];
export const DIFF_PADDING_ALPHA = 96;

const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

/** Reads the size from the header, which is far cheaper than decoding the pixels. */
export function readPngSize(png: Buffer): { width: number; height: number } {
  if (
    png.length < 24 ||
    !png.subarray(0, 8).equals(PNG_SIGNATURE) ||
    png.toString('latin1', 12, 16) !== 'IHDR'
  ) {
    throw new Error('The data does not start with a PNG header.');
  }
  return { width: png.readUInt32BE(16), height: png.readUInt32BE(20) };
}

// `zlib.crc32` is missing in the first releases of Node 20 and 22.
const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, byte) => {
  let value = byte;
  for (let bit = 0; bit < 8; bit += 1) {
    value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  }
  return value;
});

function chunk(type: string, data: Uint8Array): Buffer {
  const out = Buffer.alloc(data.length + 12);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 'latin1');
  out.set(data, 8);
  let crc = 0xffffffff;
  for (const byte of out.subarray(4, data.length + 8)) {
    crc = (CRC_TABLE[(crc ^ byte) & 255] ?? 0) ^ (crc >>> 8);
  }
  out.writeUInt32BE((crc ^ 0xffffffff) >>> 0, data.length + 8);
  return out;
}

/**
 * Writes the mask as a PNG with a palette of three entries: transparent, changed, and covered by
 * one screenshot only. Two bits per pixel take a sixteenth of the RGBA data, so the mask is faster
 * to write and smaller in the report. Without `rgba` the mask is blank.
 */
export function encodeDiffMask(
  rgba: Uint8Array | undefined,
  width: number,
  height: number,
): Buffer {
  // Each row starts with a filter byte. It stays 0, which means no filter.
  const rowBytes = Math.ceil(width / 4) + 1;
  const rows = new Uint8Array(rowBytes * height);
  if (rgba) {
    for (let y = 0; y < height; y += 1) {
      let alphaOffset = y * width * 4 + 3;
      const row = y * rowBytes + 1;
      for (let x = 0; x < width; x += 1, alphaOffset += 4) {
        const alpha = rgba[alphaOffset];
        if (!alpha) continue;
        const at = row + (x >> 2);
        rows[at] = (rows[at] ?? 0) | ((alpha === 255 ? 1 : 2) << (6 - (x & 3) * 2));
      }
    }
  }

  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 2; // bits per pixel
  header[9] = 3; // palette
  return Buffer.concat([
    PNG_SIGNATURE,
    chunk('IHDR', header),
    chunk('PLTE', Uint8Array.from([0, 0, 0, ...DIFF_MASK_COLOR, ...DIFF_PADDING_COLOR])),
    chunk('tRNS', Uint8Array.from([0, 255, DIFF_PADDING_ALPHA])),
    chunk('IDAT', deflateSync(rows)),
    chunk('IEND', new Uint8Array(0)),
  ]);
}
