import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import yaml from 'yaml';

const readWorkflow = (name) => yaml.parse(fs.readFileSync(fileURLToPath(new URL(`../.github/workflows/${name}`, import.meta.url)), 'utf8'));
const workflow = readWorkflow('release.yml');
const canary = readWorkflow('canary.yml');
const sharedWeb = readWorkflow('build-shared-web.yml');

test('manifests combine after partial build failures while publication stays strict', () => {
  assert.equal(
    workflow.jobs['combine-electron-manifests'].if,
    "${{ !cancelled() && github.event.inputs.dry_run != 'true' && needs.create-release.result == 'success' }}",
  );
  // Skipped jobs count as done; any failure still stops the release.
  assert.equal(workflow.jobs['finalize-release'].if, "${{ !cancelled() && !failure() && github.event.inputs.dry_run != 'true' }}");
});

const needsOf = (job) => [job.needs ?? []].flat();
const stepIndex = (job, matches) => job.steps.findIndex(matches);

test('Windows and Linux builds start beside the shared web build and wait for it before using it', () => {
  // await-shared-web looks the producer up by the name GitHub gives it: caller job / called job.
  const { inputs } = yaml.parse(fs.readFileSync(fileURLToPath(new URL('../.github/actions/await-shared-web/action.yml', import.meta.url)), 'utf8'));
  assert.equal(inputs.job_name.default, `shared-web / ${Object.keys(sharedWeb.jobs)[0]}`);

  const builds = [
    [workflow, 'build-desktop-electron-windows'], [workflow, 'build-desktop-electron-linux'],
    [canary, 'build-windows'], [canary, 'build-linux'],
  ];
  for (const [{ jobs }, name] of builds) {
    const job = jobs[name];
    assert.ok(jobs['shared-web'], name);
    assert.ok(!needsOf(job).includes('shared-web'), name);
    assert.deepEqual(needsOf(jobs['shared-web']), needsOf(job), name);
    assert.equal(job.permissions.actions, 'read', name);
    const restored = stepIndex(job, (step) => step.uses === './.github/actions/await-shared-web');
    const staged = stepIndex(job, (step) => step.run?.includes('build:web-assets'));
    assert.ok(restored >= 0 && restored < staged, name);
  }
});

test('nothing is published before every platform is built', () => {
  const upstream = (jobs, name, seen = new Set()) => {
    for (const need of needsOf(jobs[name])) if (!seen.has(need)) upstream(jobs, need, seen.add(need));
    return seen;
  };
  const release = upstream(workflow.jobs, 'finalize-release');
  for (const name of ['build-desktop-electron-macos', 'build-desktop-electron-windows', 'build-desktop-electron-linux', 'publish-npm', 'shared-web']) assert.ok(release.has(name), name);
  const night = upstream(canary.jobs, 'publish');
  for (const name of ['build-macos', 'build-windows', 'build-linux', 'build-android', 'publish-npm']) assert.ok(night.has(name), name);
});

test('the cross-built Intel Mac app still runs before it is uploaded', () => {
  const job = workflow.jobs['build-desktop-electron-macos'];
  const intelNode = stepIndex(job, (step) => step.uses?.startsWith('actions/setup-node@') && step.with.architecture === 'x64');
  const verified = stepIndex(job, (step) => step.run?.includes('verify-opencode-server.mjs --packaged'));
  const uploaded = stepIndex(job, (step) => step.uses?.startsWith('softprops/action-gh-release@'));
  assert.ok(intelNode >= 0 && intelNode < verified && verified < uploaded);
});

// Each fork workflow's upload step, run against a gh that keeps a release in a folder. `overlap` stands in
// for a second run of the same tag replacing the installer while this one finishes.
const fakeGh = `#!/bin/bash
case "$1 $2" in
  "release view") echo true ;;
  "release delete-asset") rm -f "$RELEASE/$4" ;;
  "release upload")
    shift 3
    for file in "$@"; do
      case "$file" in --clobber|-R|*/opencode-gui) continue ;; esac
      cp "$file" "$RELEASE/"
      case "$file" in *.yml) if [ -n "$OVERLAP" ]; then echo other-build > "$RELEASE/$OVERLAP"; fi ;; esac
    done ;;
  "release download")
    shift 3
    to="" patterns=()
    while [ $# -gt 0 ]; do
      case "$1" in -D) to="$2"; shift ;; -p) patterns+=("$2"); shift ;; -R) shift ;; esac
      shift
    done
    for pattern in "\${patterns[@]}"; do cp "$RELEASE/$pattern" "$to/" || exit 1; done ;;
esac
`;

const attach = (t, { name, manifest, installer, overlap }) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'openchamber-release-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const folder of ['bin', 'dist', 'scripts', 'release']) fs.mkdirSync(path.join(root, folder));
  fs.writeFileSync(path.join(root, 'bin', 'gh'), fakeGh, { mode: 0o755 });
  fs.copyFileSync(
    fileURLToPath(new URL('../packages/electron/scripts/verify-update-manifest.mjs', import.meta.url)),
    path.join(root, 'scripts', 'verify-update-manifest.mjs'),
  );
  const bytes = Buffer.from('this build');
  fs.writeFileSync(path.join(root, 'dist', installer), bytes);
  fs.writeFileSync(path.join(root, 'dist', `${installer}.blockmap`), 'blocks');
  fs.writeFileSync(path.join(root, 'dist', manifest), [
    'version: 2.0.0-fork.1', 'files:', `  - url: ${installer}`,
    `    sha512: ${createHash('sha512').update(bytes).digest('base64')}`, `    size: ${bytes.length}`, '',
  ].join('\n'));
  const step = readWorkflow(name).jobs.build.steps.find((candidate) => candidate.name === 'Attach to release');
  const result = spawnSync('bash', ['-eo', 'pipefail', '-c', step.run], {
    cwd: path.join(root, 'dist'),
    encoding: 'utf8',
    timeout: 30_000,
    env: {
      ...process.env,
      PATH: `${path.join(root, 'bin')}${path.delimiter}${process.env.PATH}`,
      TMPDIR: root,
      RELEASE: path.join(root, 'release'),
      OVERLAP: overlap ? installer : '',
      TAG: 'v2.0.0-fork.1',
      GITHUB_REPOSITORY: 'example/opencode-gui',
    },
  });
  return { status: result.status, offered: fs.existsSync(path.join(root, 'release', manifest)), output: `${result.stdout}${result.stderr}` };
};

for (const [name, manifest, installer] of [
  ['fork-macos-release.yml', 'signed-mac.yml', 'OpenChamber-2.0.0-fork.1-mac-arm64.zip'],
  ['fork-windows-release.yml', 'latest.yml', 'OpenChamber-2.0.0-fork.1-win-x64.exe'],
]) {
  test(`${name} never leaves a manifest over another run's installer`, { skip: process.platform === 'win32' }, (t) => {
    const alone = attach(t, { name, manifest, installer, overlap: false });
    assert.deepEqual([alone.status, alone.offered], [0, true], alone.output);
    const overlapped = attach(t, { name, manifest, installer, overlap: true });
    assert.deepEqual([overlapped.status, overlapped.offered], [1, false], overlapped.output);
  });

  test(`${name} runs one build per tag at a time`, () => {
    const { concurrency } = readWorkflow(name);
    assert.ok(concurrency.group.includes('${{ inputs.tag }}'));
    assert.equal(concurrency['cancel-in-progress'], false);
  });
}
