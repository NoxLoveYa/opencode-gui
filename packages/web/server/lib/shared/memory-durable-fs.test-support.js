// The calls a durable write makes, against a Map of path -> text: for tests that keep files in memory.
export const memoryDurableFs = (files) => ({
  open: async (file) => {
    let text = '';
    return {
      writeFile: async (data) => { text += String(data); },
      sync: async () => {},
      close: async () => { files.set(file, text); },
    };
  },
  rename: async (from, to) => {
    files.set(to, files.get(from));
    files.delete(from);
  },
  rm: async (file) => { files.delete(file); },
  chmod: async () => {},
  mkdir: async () => {},
  realpath: async (file) => file,
  lstat: async () => ({ isSymbolicLink: () => false }),
  readlink: async (file) => file,
  copyFile: async (from, to) => { files.set(to, files.get(from)); },
  link: async (from, to) => {
    if (files.has(to)) throw Object.assign(new Error('EEXIST'), { code: 'EEXIST' });
    files.set(to, files.get(from));
  },
});
