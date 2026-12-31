const MOST_TRIES = 4;

export interface Size {
  width: number;
  height: number;
}

export function largestBuffer(gl: WebGLRenderingContext | WebGL2RenderingContext): Size {
  const side: number = Math.min(gl.getParameter(gl.MAX_TEXTURE_SIZE), gl.getParameter(gl.MAX_RENDERBUFFER_SIZE));
  const [width, height]: Int32Array = gl.getParameter(gl.MAX_VIEWPORT_DIMS);
  return { width: Math.min(side, width), height: Math.min(side, height) };
}

export function sizeBuffer({ width, height }: Size, wanted: number, largest: Size, allocate: (ratio: number) => number) {
  let ratio = Math.min(wanted, largest.width / width, largest.height / height);
  for (let tries = 0; tries < MOST_TRIES; tries++) {
    const given = allocate(ratio);
    if (!(given > 0 && given < 1)) return;
    ratio *= given;
  }
}
