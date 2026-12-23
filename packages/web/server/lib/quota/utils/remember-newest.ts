export const rememberNewest = <T>(map: Map<string, T>, key: string, value: T, max = 16) => {
  map.delete(key);
  map.set(key, value);
  for (const oldest of map.keys()) {
    if (map.size <= max) break;
    map.delete(oldest);
  }
};
