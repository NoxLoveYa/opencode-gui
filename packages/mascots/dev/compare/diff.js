const read = (picture) => picture.getContext('2d').getImageData(0, 0, picture.width, picture.height);

export function difference(a, b) {
  if (a.width !== b.width || a.height !== b.height) throw new Error(`sizes differ: ${a.width}x${a.height} and ${b.width}x${b.height}`);
  const one = read(a).data;
  const two = read(b).data;
  const picture = document.createElement('canvas');
  picture.width = a.width;
  picture.height = a.height;
  const context = picture.getContext('2d');
  const out = context.createImageData(a.width, a.height);
  let total = 0;
  let off = 0;
  for (let i = 0; i < one.length; i += 4) {
    const most = Math.max(Math.abs(one[i] - two[i]), Math.abs(one[i + 1] - two[i + 1]), Math.abs(one[i + 2] - two[i + 2]));
    total += most;
    if (most > 16) off++;
    const shade = 255 - Math.min(255, most * 8);
    out.data.set([255, shade, shade, 255], i);
  }
  context.putImageData(out, 0, 0);
  const count = one.length / 4;
  return { picture, mean: total / count, off: (off / count) * 100 };
}
