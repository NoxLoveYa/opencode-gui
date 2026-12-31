const MOST_TRIES = 4;

export interface Size {
  width: number;
  height: number;
}

type Context = Pick<WebGL2RenderingContext, 'getParameter' | 'isContextLost' | 'drawingBufferWidth' | 'drawingBufferHeight'>
  & Record<'MAX_TEXTURE_SIZE' | 'MAX_RENDERBUFFER_SIZE' | 'MAX_VIEWPORT_DIMS', number>;

interface Renderer {
  domElement: Size;
  getContext(): Context;
  getPixelRatio(): number;
  setDrawingBufferSize(width: number, height: number, ratio: number): void;
  setViewport(x: number, y: number, width: number, height: number): void;
}

export function createBuffer(renderer: Renderer) {
  let fitted = '';
  let held: Size = { width: 1, height: 1 };
  let share = 1;
  let empty = false;

  return {
    held: () => held,
    empty: () => empty,
    ratio: () => renderer.getPixelRatio() * share,
    reset() {
      fitted = '';
      empty = false;
    },
    fit({ width, height }: Size, wanted: number): 'kept' | 'sized' | 'empty' {
      const gl = renderer.getContext();
      const next = `${width} ${height} ${wanted}`;
      if (empty || next === fitted || gl.isContextLost() || !(width > 0 && height > 0)) return 'kept';
      const side: number = Math.min(gl.getParameter(gl.MAX_TEXTURE_SIZE), gl.getParameter(gl.MAX_RENDERBUFFER_SIZE));
      const [widest, tallest]: Int32Array = gl.getParameter(gl.MAX_VIEWPORT_DIMS);
      let ratio = Math.min(wanted, Math.min(side, widest) / width, Math.min(side, tallest) / height);
      let least = 0;
      for (let tries = 0; tries < MOST_TRIES; tries++) {
        renderer.setDrawingBufferSize(width, height, ratio);
        least = Math.min(gl.drawingBufferWidth / renderer.domElement.width, gl.drawingBufferHeight / renderer.domElement.height);
        if (!(least > 0 && least < 1)) break;
        ratio *= least;
      }
      if (!(least > 0)) {
        if (gl.isContextLost()) return 'kept';
        empty = true;
        return 'empty';
      }
      fitted = next;
      share = least;
      held = { width: gl.drawingBufferWidth, height: gl.drawingBufferHeight };
      // three takes lengths in its own units and rounds them times its ratio, so these come back as the buffer's pixels.
      const unit = renderer.getPixelRatio();
      renderer.setViewport(0, 0, held.width / unit, held.height / unit);
      return 'sized';
    },
  };
}
