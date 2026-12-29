const gl = WebGL2RenderingContext.prototype;
const live = new Map();

for (const kind of ['Buffer', 'Texture', 'Program', 'Framebuffer', 'Renderbuffer', 'VertexArray']) {
  const create = gl[`create${kind}`];
  const remove = gl[`delete${kind}`];
  gl[`create${kind}`] = function counted(...args) {
    const made = create.apply(this, args);
    if (!live.has(this)) live.set(this, new Map());
    live.get(this).set(made, kind);
    return made;
  };
  gl[`delete${kind}`] = function counted(object) {
    live.get(this)?.delete(object);
    return remove.call(this, object);
  };
}

export function objects(canvas) {
  const counts = {};
  for (const kind of live.get(canvas.getContext('webgl2'))?.values() ?? []) counts[kind] = (counts[kind] ?? 0) + 1;
  return counts;
}

export const keep = { picture: false };
const ask = HTMLCanvasElement.prototype.getContext;
HTMLCanvasElement.prototype.getContext = function kept(type, attributes) {
  return ask.call(this, type, type === 'webgl2' && keep.picture ? { ...attributes, preserveDrawingBuffer: true } : attributes);
};

export const scissored = [];
const enable = gl.enable;
gl.enable = function watched(capability) {
  if (capability === this.SCISSOR_TEST) scissored.push(performance.now());
  return enable.call(this, capability);
};

export const drawn = { count: 0, frame: 0 };
const draw = gl.drawElements;
gl.drawElements = function watched(...args) {
  if (drawn.frame !== frames.count) drawn.count++;
  drawn.frame = frames.count;
  return draw.apply(this, args);
};

export const frames = { count: 0, cpu: [], gap: [], gpu: [], gl: null };
const request = window.requestAnimationFrame.bind(window);
let previous = 0;
window.requestAnimationFrame = (callback) => request((now) => {
  const context = frames.gl;
  const timer = context?.getExtension('EXT_disjoint_timer_query_webgl2');
  let query = null;
  if (timer) {
    query = context.createQuery();
    context.beginQuery(timer.TIME_ELAPSED_EXT, query);
  }
  const started = performance.now();
  callback(now);
  frames.cpu.push(performance.now() - started);
  if (previous) frames.gap.push(now - previous);
  previous = now;
  frames.count++;
  if (query) {
    context.endQuery(timer.TIME_ELAPSED_EXT);
    const read = () => {
      if (!context.getQueryParameter(query, context.QUERY_RESULT_AVAILABLE)) return setTimeout(read, 4);
      frames.gpu.push(context.getQueryParameter(query, context.QUERY_RESULT) / 1e6);
      context.deleteQuery(query);
    };
    setTimeout(read, 4);
  }
});

export function reset(context = null) {
  frames.gl = context;
  frames.cpu.length = 0;
  frames.gap.length = 0;
  frames.gpu.length = 0;
  previous = 0;
}
