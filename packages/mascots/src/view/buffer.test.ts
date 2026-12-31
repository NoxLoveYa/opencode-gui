import { describe, expect, test } from 'bun:test';
import type * as THREE from 'three';
import { createBuffer } from './buffer';

const WIDE = { width: 3440, height: 950 };

function context({ largest = 16384, given = (width: number) => width } = {}) {
  const canvas = { width: 0, height: 0 };
  const asked: number[] = [];
  const seen = { lost: false, viewport: [0, 0] };
  let ratio = 1;
  const gl = {
    MAX_TEXTURE_SIZE: 1,
    MAX_RENDERBUFFER_SIZE: 2,
    MAX_VIEWPORT_DIMS: 3,
    drawingBufferWidth: 0,
    drawingBufferHeight: 0,
    isContextLost: () => seen.lost,
    getParameter: (name: number) => (name === 3 ? [largest, largest] : largest),
  };
  const renderer = {
    domElement: canvas,
    getContext: () => gl,
    getPixelRatio: () => ratio,
    setDrawingBufferSize(width: number, height: number, next: number) {
      ratio = next;
      canvas.width = Math.floor(width * next);
      canvas.height = Math.floor(height * next);
      gl.drawingBufferWidth = given(canvas.width);
      gl.drawingBufferHeight = canvas.height;
      asked.push(canvas.width);
    },
    setViewport(_x: number, _y: number, width: number, height: number) {
      seen.viewport = [width * ratio, height * ratio];
    },
  };
  // SAFETY: the buffer asks the renderer for its context and canvas, sizes it and sets the viewport; the fake has all of that.
  return { buffer: createBuffer(renderer as unknown as THREE.WebGLRenderer), asked, gl, seen };
}

describe('a drawing buffer the context can hold', () => {
  test('neither side is asked past the largest the context takes', () => {
    const small = context({ largest: 4096 });
    small.buffer.fit(WIDE, 1.26);
    expect(small.asked).toEqual([4096]);
    const large = context();
    large.buffer.fit(WIDE, 1.26);
    expect(large.asked).toEqual([4334]);
  });

  test('a buffer that comes out smaller than asked is asked again at that size', () => {
    const { buffer, asked } = context({ given: (width) => Math.min(width, 3000) });
    buffer.fit(WIDE, 1.26);
    expect(asked).toHaveLength(2);
    expect(asked[1]).toBeLessThanOrEqual(3000);
    expect(buffer.held()).toEqual({ width: 1, height: 1 });
  });

  test('one that stays too small is drawn into as it is, and left alone after a few tries', () => {
    const { buffer, asked, gl, seen } = context({ given: (width) => Math.floor(width * 0.85) });
    expect(buffer.fit(WIDE, 2)).toBe('sized');
    expect(buffer.fit(WIDE, 2)).toBe('kept');
    expect(asked).toHaveLength(4);
    expect(seen.viewport[0]).toBeCloseTo(gl.drawingBufferWidth, -1);
    expect(seen.viewport[1]).toBeCloseTo(gl.drawingBufferHeight, -1);
    expect(buffer.ratio() * WIDE.width).toBeCloseTo(gl.drawingBufferWidth, -1);
  });

  test('an empty one is a failure, asked for again only after a reset', () => {
    let works = false;
    const { buffer, asked } = context({ given: (width) => (works ? width : 0) });
    expect(buffer.fit(WIDE, 1)).toBe('empty');
    expect(buffer.fit(WIDE, 1)).toBe('kept');
    expect(buffer.fit({ width: 800, height: 600 }, 1)).toBe('kept');
    expect([asked.length, buffer.empty()]).toEqual([1, true]);
    works = true;
    buffer.reset();
    expect(buffer.fit(WIDE, 1)).toBe('sized');
  });

  test('a context lost while it is sized is not a failure', () => {
    const { buffer, seen } = context({
      given: () => {
        seen.lost = true;
        return 0;
      },
    });
    expect(buffer.fit(WIDE, 1)).toBe('kept');
    expect(buffer.empty()).toBe(false);
  });
});
