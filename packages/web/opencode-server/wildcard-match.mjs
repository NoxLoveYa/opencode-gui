const foldUnit = (unit) => {
  const upper = unit.toUpperCase();
  return upper.length !== 1 || (unit > '\x7f' && upper <= '\x7f') ? unit : upper;
};

const matchGlob = (text, pattern, ignoreCase) => {
  let at = 0;
  let next = 0;
  let needed = pattern.replaceAll('*', '').length;
  let star = -1;
  let starAt = 0;
  let neededAfterStar = 0;
  while (at < text.length) {
    if (pattern[next] === '*') {
      star = next++;
      if (next === pattern.length) return true;
      starAt = at;
      neededAfterStar = needed;
    } else if (next < pattern.length && (pattern[next] === '?' || pattern[next] === text[at]
      || (ignoreCase && foldUnit(pattern[next]) === foldUnit(text[at])))) {
      at++;
      next++;
      needed--;
    } else if (star >= 0) {
      next = star + 1;
      at = ++starAt;
      needed = neededAfterStar;
      if (text.length - at < needed) return false;
    } else return false;
  }
  while (pattern[next] === '*') next++;
  return next === pattern.length;
};

export const wildcardMatch = (input, pattern, ignoreCase = process.platform === 'win32') => {
  const text = input.replaceAll('\\', '/');
  const glob = pattern.replaceAll('\\', '/');
  return matchGlob(text, glob, ignoreCase) || (glob.endsWith(' *') && matchGlob(text, glob.slice(0, -2), ignoreCase));
};
