import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { matchWildcard } from './wildcard-match.mjs';

test('matches permission patterns the way OpenCode does', () => {
  for (const [input, pattern, ignoreCase, expected] of [
    ['git status', 'git *', false, true],
    ['git', 'git *', false, true],
    ['gitk', 'git *', false, false],
    ['git', '* *', false, true],
    ['', '*', false, true],
    ['', '', false, true],
    ['a.b', 'a?b', false, true],
    ['axb', 'a.b', false, false],
    ['(x)+[y]', '(x)+[*]', false, true],
    ['src\\a\nb.ts', 'src/*.ts', false, true],
    ['abcbd', 'a*b?', false, true],
    ['abc', 'a*b*c*d', false, false],
    ['GIT x', 'git *', true, true],
    ['GIT x', 'git *', false, false],
    ['É', 'é', true, true],
    ['ſ', 's', true, false],
    ['ß', 'SS', true, false],
  ]) {
    assert.equal(matchWildcard(input, pattern, ignoreCase), expected, JSON.stringify({ input, pattern, ignoreCase }));
  }
});

test('a here-string full of asterisks that does not match its own pattern returns at once', () => {
  const text = `@'\n${'- **one** area = width * height * depth\n'.repeat(200)}'@.Replace`;
  const started = performance.now();
  assert.equal(matchWildcard(`${text}('one','1')`, `${text} *`, true), false);
  assert.ok(performance.now() - started < 1000);
});

test('a long script, compared with the pattern OpenCode makes from it, answers at once', () => {
  const run = spawnSync(process.execPath, ['--input-type=module', '-e', `
    import { matchWildcard } from ${JSON.stringify(new URL('./wildcard-match.mjs', import.meta.url).href)};
    const bodies = ['const area = width * height * scale; /* note */\\n'.repeat(2_000), '/*' + '-'.repeat(100_000), '*' + '0,'.repeat(50_000)];
    console.log(JSON.stringify(bodies.flatMap((body) => {
      const script = "@'\\n" + body + "\\n'@.Replace";
      return [matchWildcard(script + '("a", "b")', script + ' *', true), matchWildcard(script + ' "a"', script + ' *', true)];
    })));
  `], { encoding: 'utf8', timeout: 10_000 });
  assert.equal(run.error, undefined);
  assert.equal(run.stdout.trim(), '[false,true,false,true,false,true]', run.stderr);
});

// OpenCode's own matcher (packages/core/src/util/wildcard.ts, 2.6.6), the behavior to keep.
const upstream = (pattern, ignoreCase) => {
  let escaped = pattern.replaceAll('\\', '/').replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.');
  if (escaped.endsWith(' .*')) escaped = escaped.slice(0, -3) + '( .*)?';
  const compiled = new RegExp(`^${escaped}$`, ignoreCase ? 'si' : 's');
  return (input) => compiled.test(input.replaceAll('\\', '/'));
};

const words = (alphabet, length) => {
  let longest = [''];
  const all = [''];
  for (let i = 0; i < length; i++) {
    longest = longest.flatMap((word) => alphabet.map((unit) => word + unit));
    all.push(...longest);
  }
  return all;
};

test('matches exactly what OpenCode matches, for every short text and pattern', () => {
  const texts = [...words(['a', 'B', ' ', '/'], 4), 'a\nb', 'a.b', 'aXb', 'É', 'ß', 'SS', 'ſ', 's', '\u212a', 'k', '😀', 'a*', '$&', '[a]', '^a$'];
  const patterns = [...words(['a', 'b', ' ', '*', '?', '\\'], 4), 'a.b', 'é', 'ẞ', 'S', 'ſ', 'K', '\u212a', '[a]', '(a|b)', '$&', '^a$'];
  const mismatches = [];
  for (const ignoreCase of [true, false]) {
    for (const pattern of patterns) {
      const expected = upstream(pattern, ignoreCase);
      for (const text of texts) {
        if (matchWildcard(text, pattern, ignoreCase) !== expected(text)) mismatches.push({ text, pattern, ignoreCase });
      }
    }
  }
  assert.deepEqual(mismatches, []);
});
