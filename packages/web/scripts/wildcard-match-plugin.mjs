import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const WILDCARD_MATCH_SHA256 = '6fab53532818df3af0a539463e6d4898958323f1c613136fb07ca8e8f2bddf73';
const replacement = fileURLToPath(new URL('../opencode-server/wildcard-match.mjs', import.meta.url));

export const wildcardMatchPlugin = (installs) => ({
  name: 'opencode-wildcard-match',
  setup(build) {
    build.onResolve({ filter: /^openchamber:wildcard-match$/ }, () => ({ path: replacement }));
    build.onLoad({ filter: /[/\\]@opencode[/\\]core[/\\]dist[/\\]chunks[/\\][^/\\]+\.js$/ }, async (args) => {
      const install = fs.realpathSync.native(path.resolve(args.path, '../../..'));
      if (!installs.has(install)) installs.set(install, false);
      const code = await Bun.file(args.path).text();
      const match = code.match(/(function \w+\(input, pattern, ignoreCase = process\.platform === "win32"\) \{\n)([\s\S]*?)\n\}/);
      if (!match) return undefined;
      const body = new Bun.CryptoHasher('sha256').update(match[2]).digest('hex');
      if (body !== WILDCARD_MATCH_SHA256) throw new Error('OpenCode changed Wildcard.match. Carry its new rules into opencode-server/wildcard-match.mjs, then update WILDCARD_MATCH_SHA256.');
      installs.set(install, true);
      return {
        loader: 'js',
        contents: `import { wildcardMatch as __ocWildcardMatch } from "openchamber:wildcard-match";\n${code.replace(match[0], () => `${match[1]}  return __ocWildcardMatch(input, pattern, ignoreCase);\n}`)}`,
      };
    });
  },
});

export const assertWildcardMatchersRewritten = (installs) => {
  const missed = [...installs].filter(([, rewritten]) => !rewritten).map(([install]) => install);
  if (installs.size === 0 || missed.length > 0) {
    throw new Error(`Failed to rewrite the wildcard matcher in every loaded @opencode/core. Missed: ${missed.join(', ') || 'no installation was loaded'}`);
  }
};
