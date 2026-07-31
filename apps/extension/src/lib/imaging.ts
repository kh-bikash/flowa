/**
 * Pure image helpers, split out of the capture path so they can be tested without
 * a browser (OffscreenCanvas and ImageBitmap only exist inside the worker).
 */

/**
 * Decode a `data:` URL's payload to bytes.
 *
 * Backed by an explicit ArrayBuffer so the result is `Uint8Array<ArrayBuffer>`
 * rather than `<ArrayBufferLike>` — the latter is not a valid `BlobPart`, since it
 * could in principle be a SharedArrayBuffer.
 */
export function dataUrlToBytes(dataUrl: string): Uint8Array<ArrayBuffer> {
  const comma = dataUrl.indexOf(',');
  const base64 = comma === -1 ? dataUrl : dataUrl.slice(comma + 1);
  const binary = atob(base64);

  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export function bytesToBase64(bytes: Uint8Array<ArrayBufferLike>): string {
  // btoa needs a string, and String.fromCharCode(...bytes) overflows the call
  // stack on anything image-sized, so build it in chunks.
  const CHUNK = 0x8000;
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + CHUNK));
  }
  return btoa(binary);
}

/** Aspect-preserving downscale that never enlarges a small window. */
export function fitWidth(width: number, height: number, maxWidth: number): { width: number; height: number } {
  const scale = Math.min(1, maxWidth / width);
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

/** Rec. 601 luma, the same weighting a greyscale conversion would use. */
export function luminance(r: number, g: number, b: number): number {
  return 0.299 * r + 0.587 * g + 0.114 * b;
}

/**
 * Average hash: one bit per cell, set when that cell is at least as bright as the
 * frame's mean. Takes the already-extracted luminances so the caller owns the
 * canvas work.
 */
export function averageHashFromLuminance(values: readonly number[]): string {
  if (values.length === 0) return '';
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
  return values.map((value) => (value >= mean ? '1' : '0')).join('');
}

/**
 * Bit distance between two hashes. Returns Infinity for mismatched lengths so a
 * comparison against a hash from an older build can never read as "unchanged".
 */
export function hammingDistance(a: string, b: string): number {
  if (a.length !== b.length || a.length === 0) return Number.POSITIVE_INFINITY;

  let distance = 0;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) distance += 1;
  }
  return distance;
}
