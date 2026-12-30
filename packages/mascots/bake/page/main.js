const post = async (name, body) => {
  const response = await fetch(`/${name}`, { method: 'POST', body });
  if (!response.ok) throw new Error(await response.text());
};

const bake = (id) => new Promise((resolve, reject) => {
  const worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
  worker.onmessage = ({ data }) => {
    worker.terminate();
    if (data.error) reject(new Error(data.error));
    else resolve(data);
  };
  worker.onerror = (event) => reject(new Error(event.message || `the worker of ${id} could not start`));
  worker.postMessage(id);
});

try {
  for (const id of ['claude', 'astra', 'whale']) {
    const { file, notes } = await bake(id);
    await post('log', notes);
    await post(`${id}.bin`, file);
  }
  await post('done', '');
} catch (error) {
  await post('fail', String(error.stack ?? error));
}
