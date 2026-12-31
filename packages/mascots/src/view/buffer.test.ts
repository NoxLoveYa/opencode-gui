import { describe, expect, test } from 'bun:test';
import { sizeBuffer } from './buffer';

const WIDE = { width: 3440, height: 950 };

function sized(wanted: number, largest: number, given: (width: number) => number) {
  const tried: number[] = [];
  sizeBuffer(WIDE, wanted, { width: largest, height: largest }, (ratio) => {
    tried.push(ratio);
    const width = Math.floor(WIDE.width * ratio);
    return given(width) / width;
  });
  return tried.map((ratio) => Math.floor(WIDE.width * ratio));
}

describe('a drawing buffer the context can hold', () => {
  test('neither side is asked past the largest the context takes', () => {
    expect(sized(1.26, 4096, (width) => width)).toEqual([4096]);
    expect(sized(1.26, 16384, (width) => width)).toEqual([4334]);
  });

  test('a buffer that comes out smaller than asked is asked again at that size, and not for ever', () => {
    const shrunk = sized(1.26, 16384, (width) => Math.min(width, 3000));
    expect(shrunk).toHaveLength(2);
    expect(shrunk[1]).toBeLessThanOrEqual(3000);
    expect(sized(1.26, 16384, (width) => width - 1)).toHaveLength(4);
    expect(sized(1.26, 16384, () => 0)).toHaveLength(1);
  });
});
