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

// The fork workflows' release steps, run against a gh that keeps a release in a folder. `overlap` stands in
// for something replacing the installer while the attach step finishes.
const fakeGh = `#!/bin/bash
case "$1 $2" in
  "release view") echo "\${DRAFT:-true}" ;;
  "release edit") echo "$*" > "$RELEASE.published" ;;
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
    if [ \${#patterns[@]} -eq 0 ]; then cp "$RELEASE"/* "$to/"; exit; fi
    for pattern in "\${patterns[@]}"; do cp "$RELEASE/$pattern" "$to/" || exit 1; done ;;
esac
`;

const releaseFolder = (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'openchamber-release-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const folder of ['bin', 'dist', 'scripts', 'release', 'packages/electron/scripts']) fs.mkdirSync(path.join(root, folder), { recursive: true });
  fs.writeFileSync(path.join(root, 'bin', 'gh'), fakeGh, { mode: 0o755 });
  // The attach step calls it from dist/, the publish step from the repository root.
  for (const folder of ['scripts', 'packages/electron/scripts']) {
    fs.copyFileSync(
      fileURLToPath(new URL('../packages/electron/scripts/verify-update-manifest.mjs', import.meta.url)),
      path.join(root, folder, 'verify-update-manifest.mjs'),
    );
  }
  return root;
};

const writeBuild = (folder, { manifest, installer }) => {
  const bytes = Buffer.from('this build');
  fs.writeFileSync(path.join(folder, installer), bytes);
  fs.writeFileSync(path.join(folder, `${installer}.blockmap`), 'blocks');
  fs.writeFileSync(path.join(folder, manifest), [
    'version: 2.0.0-fork.1', 'files:', `  - url: ${installer}`,
    `    sha512: ${createHash('sha512').update(bytes).digest('base64')}`, `    size: ${bytes.length}`, '',
  ].join('\n'));
};

const runStep = (root, cwd, run, env = {}) => {
  const result = spawnSync('bash', ['-eo', 'pipefail', '-c', run], {
    cwd,
    encoding: 'utf8',
    timeout: 30_000,
    env: {
      ...process.env,
      PATH: `${path.join(root, 'bin')}${path.delimiter}${process.env.PATH}`,
      TMPDIR: root,
      RELEASE: path.join(root, 'release'),
      TAG: 'v2.0.0-fork.1',
      GITHUB_REPOSITORY: 'example/opencode-gui',
      ...env,
    },
  });
  return { status: result.status, output: `${result.stdout}${result.stderr}` };
};

const stepNamed = (job, name) => job.steps.find((candidate) => candidate.name === name);

const attach = (t, { name, manifest, installer, overlap }) => {
  const root = releaseFolder(t);
  writeBuild(path.join(root, 'dist'), { manifest, installer });
  const { run } = stepNamed(readWorkflow(name).jobs.attach, 'Attach to release');
  const result = runStep(root, path.join(root, 'dist'), run, { OVERLAP: overlap ? installer : '' });
  return { ...result, offered: fs.existsSync(path.join(root, 'release', manifest)) };
};

const forkBuilds = [
  ['fork-macos-release.yml', 'signed-mac.yml', 'OpenChamber-2.0.0-fork.1-mac-arm64.zip'],
  ['fork-windows-release.yml', 'latest.yml', 'OpenChamber-2.0.0-fork.1-win-x64.exe'],
];
const publishWorkflow = readWorkflow('fork-publish-release.yml');

for (const [name, manifest, installer] of forkBuilds) {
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

  // A lock that drops the waiting job would lose an attach; one around the build would end the parallel builds.
  test(`${name} attaches under the publish lock and builds outside it`, () => {
    const { build, attach: attaching } = readWorkflow(name).jobs;
    assert.deepEqual(attaching.concurrency, publishWorkflow.jobs.publish.concurrency);
    assert.equal(attaching.concurrency.queue, 'max');
    assert.equal(build.concurrency, undefined);
    assert.equal(attaching.needs, 'build');
    const handed = build.steps.find((step) => step.uses?.startsWith('actions/upload-artifact@')).with;
    const taken = attaching.steps.find((step) => step.uses?.startsWith('actions/download-artifact@')).with;
    assert.equal(taken.name, handed.name);
    assert.equal(taken.path, stepNamed(attaching, 'Attach to release')['working-directory']);
    for (const file of [manifest, installer, `${installer}.blockmap`]) {
      const pattern = file.replace('2.0.0-fork.1', '*');
      assert.ok(handed.path.split('\n').includes(`${taken.path}/${pattern}`), pattern);
    }
  });
}

const publish = (t, { draft = 'true', spoil = () => {} } = {}) => {
  const root = releaseFolder(t);
  const release = path.join(root, 'release');
  for (const [, manifest, installer] of forkBuilds) writeBuild(release, { manifest, installer });
  spoil(release);
  const { run } = stepNamed(publishWorkflow.jobs.publish, 'Publish the release');
  const result = runStep(root, root, run, { DRAFT: draft });
  const published = fs.existsSync(`${release}.published`) ? fs.readFileSync(`${release}.published`, 'utf8') : '';
  return { ...result, published };
};

test('a complete draft is published as the latest release', { skip: process.platform === 'win32' }, (t) => {
  const result = publish(t);
  assert.equal(result.status, 0, result.output);
  assert.match(result.published, /release edit v2\.0\.0-fork\.1 --draft=false --latest/);
});

test('nothing is published from a live release, an incomplete draft or a manifest that does not match', { skip: process.platform === 'win32' }, (t) => {
  const cases = { 'already published': { draft: 'false' } };
  for (const [, manifest, installer] of forkBuilds) {
    for (const file of [installer, `${installer}.blockmap`, manifest]) {
      cases[`without ${file}`] = { spoil: (release) => fs.rmSync(path.join(release, file)) };
    }
    cases[`another installer under ${manifest}`] = { spoil: (release) => fs.writeFileSync(path.join(release, installer), 'other build') };
  }
  for (const [name, options] of Object.entries(cases)) {
    const result = publish(t, options);
    assert.deepEqual([result.status, result.published], [1, ''], `${name}: ${result.output}`);
  }
});
