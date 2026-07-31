import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  averageHashFromLuminance,
  bytesToBase64,
  dataUrlToBytes,
  fitWidth,
  hammingDistance,
  luminance,
} from './imaging.ts';

describe('fitWidth', () => {
  it('scales down preserving aspect ratio', () => {
    assert.deepEqual(fitWidth(2560, 1440, 1280), { width: 1280, height: 720 });
  });

  it('never enlarges a window narrower than the cap', () => {
    assert.deepEqual(fitWidth(800, 600, 1280), { width: 800, height: 600 });
  });

  it('never rounds a dimension to zero', () => {
    const { width, height } = fitWidth(2000, 1, 10);
    assert.ok(width >= 1 && height >= 1);
  });
});

describe('base64 round-trip', () => {
  it('survives a payload larger than the chunk size', () => {
    // Guards the chunking in bytesToBase64: String.fromCharCode(...bytes) on a
    // full screenshot overflows the call stack.
    const bytes = new Uint8Array(0x8000 * 2 + 17);
    for (let i = 0; i < bytes.length; i += 1) bytes[i] = i % 256;

    const decoded = dataUrlToBytes(`data:image/jpeg;base64,${bytesToBase64(bytes)}`);
    assert.equal(decoded.length, bytes.length);
    assert.deepEqual(decoded, bytes);
  });

  it('accepts a bare base64 string with no data: prefix', () => {
    assert.deepEqual(dataUrlToBytes(bytesToBase64(new Uint8Array([1, 2, 3]))), new Uint8Array([1, 2, 3]));
  });
});

describe('luminance', () => {
  it('maps black and white to the ends of the range', () => {
    assert.equal(luminance(0, 0, 0), 0);
    assert.equal(Math.round(luminance(255, 255, 255)), 255);
  });

  it('weights green most heavily', () => {
    assert.ok(luminance(0, 255, 0) > luminance(255, 0, 0));
    assert.ok(luminance(255, 0, 0) > luminance(0, 0, 255));
  });
});

describe('averageHashFromLuminance', () => {
  it('emits one bit per cell', () => {
    assert.equal(averageHashFromLuminance([0, 1, 2, 3]).length, 4);
  });

  it('sets bits at or above the mean', () => {
    assert.equal(averageHashFromLuminance([0, 0, 100, 100]), '0011');
  });

  it('returns all ones for a flat frame, since every cell equals the mean', () => {
    assert.equal(averageHashFromLuminance([50, 50, 50, 50]), '1111');
  });

  it('returns an empty hash for no input rather than throwing', () => {
    assert.equal(averageHashFromLuminance([]), '');
  });
});

describe('hammingDistance', () => {
  it('counts differing bits', () => {
    assert.equal(hammingDistance('0000', '0000'), 0);
    assert.equal(hammingDistance('0000', '0101'), 2);
  });

  it('is Infinity for mismatched lengths, so an old hash never reads as unchanged', () => {
    assert.equal(hammingDistance('0000', '00000'), Number.POSITIVE_INFINITY);
  });

  it('is Infinity for empty hashes, so a failed hash never suppresses a capture', () => {
    assert.equal(hammingDistance('', ''), Number.POSITIVE_INFINITY);
  });
});
