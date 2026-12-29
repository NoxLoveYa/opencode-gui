import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const WILDCARD_MODULE = '// src/util/wildcard.ts';
const WILDCARD_MATCH = /(function \w+\(input, pattern, ignoreCase = process\.platform === "win32"\) \{)[\s\S]*?new RegExp\("\^" \+ escaped[^\n]*\n\}/;

export const replaceWildcardMatch = (code) => {
  if (!code.includes(WILDCARD_MODULE)) return undefined;
  if (!WILDCARD_MATCH.test(code)) throw new Error('Cannot find the OpenCode wildcard regex');
  const replaced = code.replace(WILDCARD_MATCH, '$1\n  return __ocMatchWildcard(input, pattern, ignoreCase);\n}');
  return `import { matchWildcard as __ocMatchWildcard } from "openchamber:wildcard-match";\n${replaced}`;
};

// external: https://github.com/anomalyco/opencode/pull/75510 Drop this once the pinned OpenCode has it.
export const wildcardMatchPlugin = (installs) => ({
  name: 'opencode-wildcard-match',
  setup(build) {
    build.onResolve({ filter: /^openchamber:wildcard-match$/ }, () => ({
      path: fileURLToPath(new URL('../opencode-server/wildcard-match.mjs', import.meta.url)),
    }));
    build.onLoad({ filter: /[/\\]@opencode[/\\]core[/\\]dist[/\\]chunks[/\\][^/\\]+\.js$/ }, async (args) => {
      // Bun installs one copy of core per set of peer dependencies, and each loaded copy has its own matcher.
      // The real path keeps a symlink or a Windows short name from counting as a second copy.
      const install = fs.realpathSync.native(path.resolve(args.path, '../../..'));
      if (!installs.has(install)) installs.set(install, false);
      const contents = replaceWildcardMatch(await fs.promises.readFile(args.path, 'utf8'));
      if (contents === undefined) return undefined;
      installs.set(install, true);
      return { loader: 'js', contents };
    });
  },
});

export const assertWildcardMatchersRewritten = (installs) => {
  const missed = [...installs].filter(([, rewritten]) => !rewritten).map(([install]) => install);
  if (installs.size === 0 || missed.length > 0) {
    throw new Error(`Failed to replace the OpenCode wildcard regex in every loaded @opencode/core. Missed: ${missed.join(', ') || 'no installation was loaded'}`);
  }
};
