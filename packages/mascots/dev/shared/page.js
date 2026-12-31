export const LAYOUTS = {
  stage: { kind: 'stage', width: 1200, height: 800, scale: 567, x: 600, home: 600, crown: 99 },
  companion: { kind: 'companion', width: 422, height: 800, scale: 514, x: 200, crown: 287 },
  bust: { kind: 'bust', width: 176, height: 168, scale: 292, x: 88, crown: 34 },
};
export const BOARDS = { stage: { x: 940, y: 288 }, companion: { x: 682, y: 360 }, bust: { x: 264, y: 20 } };
export const IDS = ['claude', 'astra', 'whale'];
export const PAGE = '#1a1817';

export const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

export async function until(what, ready, ms = 60_000) {
  const end = Date.now() + ms;
  while (!ready()) {
    if (Date.now() > end) throw new Error(`still waiting for ${what}`);
    await sleep(10);
  }
}

export async function post(name, body) {
  const response = await fetch(`/${name}`, { method: 'POST', body });
  if (!response.ok) throw new Error(await response.text());
}

export function canvasFor(layout) {
  const canvas = document.createElement('canvas');
  canvas.style.width = `${layout.width}px`;
  canvas.style.height = `${layout.height}px`;
  document.body.append(canvas);
  return canvas;
}

export function copy(source, background = PAGE) {
  const picture = document.createElement('canvas');
  picture.width = source.clientWidth || source.width;
  picture.height = source.clientHeight || source.height;
  const context = picture.getContext('2d');
  context.fillStyle = background;
  context.fillRect(0, 0, picture.width, picture.height);
  context.drawImage(source, 0, 0, picture.width, picture.height);
  return picture;
}

export function sheet(name, rows) {
  const gap = 8;
  const label = 22;
  const width = Math.max(...rows.map((row) => row.reduce((sum, cell) => sum + cell.picture.width + gap, gap)));
  const heights = rows.map((row) => Math.max(...row.map((cell) => cell.picture.height)) + label + gap);
  const out = document.createElement('canvas');
  out.width = width;
  out.height = heights.reduce((a, b) => a + b, gap);
  const context = out.getContext('2d');
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, out.width, out.height);
  context.fillStyle = '#000000';
  context.font = '16px sans-serif';
  let y = gap;
  rows.forEach((row, r) => {
    let x = gap;
    for (const cell of row) {
      context.fillText(cell.label, x, y + 15);
      context.drawImage(cell.picture, x, y + label);
      x += cell.picture.width + gap;
    }
    y += heights[r];
  });
  return new Promise((resolve) => out.toBlob(resolve, 'image/png')).then((blob) => post(name, blob));
}

export async function main(run, renderer) {
  addEventListener('error', (event) => post('fail', String(event.error?.stack ?? event.message)));
  addEventListener('unhandledrejection', (event) => post('fail', String(event.reason?.stack ?? event.reason)));
  try {
    await sleep(2000);
    await until('the graphics context', () => !renderer?.getContext().isContextLost());
    await run();
    await post('done', '');
  } catch (error) {
    await post('fail', String(error.stack ?? error));
  }
}
