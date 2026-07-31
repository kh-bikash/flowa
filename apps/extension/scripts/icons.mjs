import { deflateSync } from 'node:zlib';

/**
 * Generates the extension's PNG icons at build time.
 *
 * Chrome's action icons must be raster (no SVG), and the alternative is committing
 * four binaries that nobody can review in a diff. Writing a small PNG encoder
 * keeps the artwork as ~40 lines of readable arithmetic instead.
 */

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);

  const typeAndData = Buffer.concat([Buffer.from(type, 'ascii'), data]);

  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(typeAndData), 0);

  return Buffer.concat([length, typeAndData, crc]);
}

/** Encode raw RGBA (row-major, 4 bytes per pixel) as a PNG. */
function encodePng(width, height, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // colour type: RGBA
  ihdr[10] = 0; // deflate
  ihdr[11] = 0; // adaptive filtering
  ihdr[12] = 0; // no interlace

  // One filter byte (0 = None) per scanline.
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y += 1) {
    raw[y * (stride + 1)] = 0;
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }

  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const INK = [0x11, 0x16, 0x22]; // near-black plate
const ACCENT = [0x7c, 0x9c, 0xf5]; // periwinkle aperture

/**
 * An aperture: rounded plate, open ring, solid pupil. Supersampled 3x3 per pixel
 * for antialiasing, which matters a lot at 16px.
 */
function drawIcon(size) {
  const rgba = Buffer.alloc(size * size * 4);
  const samples = 3;
  const radius = size * 0.22; // corner radius of the plate

  const centre = size / 2;
  const ringOuter = size * 0.34;
  const ringInner = size * 0.25;
  const pupil = size * 0.13;

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      let plate = 0;
      let mark = 0;

      for (let sy = 0; sy < samples; sy += 1) {
        for (let sx = 0; sx < samples; sx += 1) {
          const px = x + (sx + 0.5) / samples;
          const py = y + (sy + 0.5) / samples;

          // Rounded-rectangle test: clamp to the inner box, measure the overhang.
          const dx = Math.max(radius - px, px - (size - radius), 0);
          const dy = Math.max(radius - py, py - (size - radius), 0);
          if (Math.hypot(dx, dy) <= radius) plate += 1;

          const distance = Math.hypot(px - centre, py - centre);
          if ((distance <= ringOuter && distance >= ringInner) || distance <= pupil) mark += 1;
        }
      }

      const total = samples * samples;
      const plateAlpha = plate / total;
      const markAlpha = mark / total;

      const offset = (y * size + x) * 4;
      if (plateAlpha === 0) continue;

      // Composite accent over ink, then apply the plate's own coverage as alpha.
      for (let channel = 0; channel < 3; channel += 1) {
        rgba[offset + channel] = Math.round(INK[channel] * (1 - markAlpha) + ACCENT[channel] * markAlpha);
      }
      rgba[offset + 3] = Math.round(plateAlpha * 255);
    }
  }

  return encodePng(size, size, rgba);
}

export const ICON_SIZES = [16, 32, 48, 128];

export function renderIcons() {
  return ICON_SIZES.map((size) => ({ size, bytes: drawIcon(size) }));
}
