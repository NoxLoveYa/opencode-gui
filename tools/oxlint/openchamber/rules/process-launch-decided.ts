import { defineRule } from "@oxlint/plugins";
import type { ESTree } from "@oxlint/plugins";

import { isTestFile } from "../shared/scope.ts";

const LAUNCHERS = ["spawn", "spawnSync", "execFile", "execFileSync", "execSync", "fork"];
const INJECTED = ["spawnImpl", "spawnProcess", "spawnSyncFn", "spawnSyncImpl", "spawnSyncProcess", "spawnMaster", "spawnGuard", "execFileImpl", "execFileAsync"];
const MEMBERS = new Set([...LAUNCHERS.filter((name) => name !== "fork"), ...INJECTED]);
const NATIVE = new Set(["node:child_process", "child_process"]);
const CLEANED_MODULES = /(?:\/git-process\/index|\/reachable-disk)\.js$/;
const SCOPE = /\/(packages\/(?:web\/server|electron)\/(?!scripts\/|.*(?:test-support|fixtures?\/|\.fixture\.)).*\.(?:ts|mjs|cjs|js))$/;

const DECIDED: Record<string, [launches: number, decision: string]> = {
  "packages/electron/dev-dock-identity.mjs": [1, "no user code: system tool with fixed arguments"],
  "packages/electron/early-startup.mjs": [1, "no user code: system tool with fixed arguments"],
  "packages/electron/keep-awake.mjs": [1, "no user code: system tool with fixed arguments"],
  "packages/electron/linux-app-discovery.mjs": [3, "desktop: gone from process.env once the server started"],
  "packages/electron/linux-package-install.mjs": [2, "no user code: system tool with fixed arguments"],
  "packages/electron/linux-relaunch.mjs": [1, "no user code: OpenChamber's own program"],
  "packages/electron/linux-window-blur.mjs": [1, "no user code: OpenChamber's own program"],
  "packages/electron/mac-shipit-job.mjs": [2, "no user code: system tool with fixed arguments"],
  "packages/electron/macos-titlebar.mjs": [1, "no user code: system tool with fixed arguments"],
  "packages/electron/main.mjs": [7, "desktop: gone from process.env once the server started"],
  "packages/electron/opencode-killer.mjs": [2, "no user code: system tool with fixed arguments"],
  "packages/electron/server-service/desktop.mjs": [1, "needs the password: OpenChamber itself"],
  "packages/electron/server-service/notifier.mjs": [2, "no user code: OpenChamber's own program"],
  "packages/electron/server-service/oom-scope.mjs": [1, "no user code: system tool with fixed arguments"],
  "packages/electron/shell-environment.mjs": [1, "desktop: runs before the server puts the password in process.env"],
  "packages/electron/ssh-manager.mjs": [2, "desktop: gone from process.env once the server started"],
  "packages/electron/updater-capability.mjs": [1, "no user code: system tool with fixed arguments"],
  "packages/electron/windows-app-discovery.mjs": [2, "no user code: system tool with fixed arguments"],
  "packages/electron/windows-toast-shortcut.mjs": [1, "no user code: system tool with fixed arguments"],
  "packages/web/server/lib/claude-accounts/claude-cli.ts": [2, "cleaned"],
  "packages/web/server/lib/cloudflare-tunnel.ts": [2, "cleaned"],
  "packages/web/server/lib/dev-servers/routes.ts": [1, "no user code: system tool with fixed arguments"],
  "packages/web/server/lib/diagnostics/opencode-load.ts": [1, "no user code: system tool with fixed arguments"],
  "packages/web/server/lib/dictation/local/holos.ts": [1, "no user code: OpenChamber's own program"],
  "packages/web/server/lib/dictation/local/model-downloader.ts": [2, "no user code: OpenChamber's own program"],
  "packages/web/server/lib/dictation/local/worker-client.ts": [1, "no user code: OpenChamber's own program"],
  "packages/web/server/lib/directory-reachability/probe-process.ts": [1, "no user code: OpenChamber's own program"],
  "packages/web/server/lib/environment/runtime.ts": [1, "cleaned"],
  "packages/web/server/lib/fs/content-search.ts": [1, "cleaned"],
  "packages/web/server/lib/fs/exec-command.ts": [2, "cleaned"],
  "packages/web/server/lib/fs/reveal-routes.ts": [1, "cleaned"],
  "packages/web/server/lib/fs/search.ts": [1, "cleaned by git-process"],
  "packages/web/server/lib/fs/windows-shell-open.ts": [1, "cleaned"],
  "packages/web/server/lib/fs/workspace-file-names.ts": [1, "cleaned by git-process"],
  "packages/web/server/lib/git-process/index.ts": [6, "cleaned by git-process"],
  "packages/web/server/lib/git/credential-resolver.ts": [1, "cleaned"],
  "packages/web/server/lib/git/network-operations.ts": [3, "cleaned by git-process"],
  "packages/web/server/lib/git/repository-credential-helper-runtime.ts": [1, "started by Git, inherits its cleaned environment"],
  "packages/web/server/lib/git/service.ts": [2, "cleaned"],
  "packages/web/server/lib/git/ssh-auth-sock.ts": [1, "cleaned"],
  "packages/web/server/lib/git/ssh-host-alias.ts": [1, "cleaned"],
  "packages/web/server/lib/git/ssh-wrapper-runtime.ts": [1, "started by Git, inherits its cleaned environment"],
  "packages/web/server/lib/git/transport-config.ts": [2, "cleaned by git-process"],
  "packages/web/server/lib/gitea/gt-cli.ts": [0, "cleaned"],
  "packages/web/server/lib/github/gh-cli-credential.ts": [1, "cleaned"],
  "packages/web/server/lib/gitlab/glab-credential.ts": [0, "cleaned"],
  "packages/web/server/lib/guests/clone.ts": [1, "cleaned by git-process"],
  "packages/web/server/lib/guests/plugin-secret-vault.ts": [1, "cleaned"],
  "packages/web/server/lib/guests/service-registry.ts": [1, "no user code: system tool with fixed arguments"],
  "packages/web/server/lib/guests/service.ts": [1, "cleaned: the child gets an allowlist"],
  "packages/web/server/lib/inotify.ts": [1, "no user code: OpenChamber's own program"],
  "packages/web/server/lib/machine-work/move-durability.ts": [1, "cleaned"],
  "packages/web/server/lib/ngrok-tunnel.ts": [3, "cleaned"],
  "packages/web/server/lib/node-self/machine-icon.ts": [1, "no user code: system tool with fixed arguments"],
  "packages/web/server/lib/node-self/resources.ts": [1, "no user code: system tool with fixed arguments"],
  "packages/web/server/lib/nodes/enroll.ts": [1, "cleaned"],
  "packages/web/server/lib/opencode/bundled-opencode-server.ts": [1, "cleaned"],
  "packages/web/server/lib/opencode/claude-cli-auth.ts": [4, "cleaned"],
  "packages/web/server/lib/opencode/cli-upgrade.ts": [1, "cleaned"],
  "packages/web/server/lib/opencode/compatibility.ts": [1, "cleaned"],
  "packages/web/server/lib/opencode/darwin-managed-process.ts": [3, "no user code: OpenChamber's own program"],
  "packages/web/server/lib/opencode/darwin-process-lease.ts": [2, "cleaned"],
  "packages/web/server/lib/opencode/env-runtime.ts": [4, "cleaned"],
  "packages/web/server/lib/opencode/lifecycle.ts": [1, "cleaned"],
  "packages/web/server/lib/opencode/managed-process-registry.ts": [1, "no user code: system tool with fixed arguments"],
  "packages/web/server/lib/opencode/managed-process-stop.ts": [1, "no user code: system tool with fixed arguments"],
  "packages/web/server/lib/opencode/v1-migration-import.ts": [1, "cleaned"],
  "packages/web/server/lib/opencode/v2-install.ts": [2, "cleaned"],
  "packages/web/server/lib/opencode/windows-process-identity.ts": [1, "no user code: system tool with fixed arguments"],
  "packages/web/server/lib/package-manager-probe.ts": [2, "cleaned"],
  "packages/web/server/lib/package-manager.ts": [1, "cleaned"],
  "packages/web/server/lib/project-identity/index.ts": [1, "cleaned"],
  "packages/web/server/lib/quota/providers/claude/auth.ts": [1, "no user code: system tool with fixed arguments"],
  "packages/web/server/lib/quota/providers/cursor.ts": [1, "cleaned"],
  "packages/web/server/lib/routing/iuliia/power-throttling.ts": [1, "no user code: system tool with fixed arguments"],
  "packages/web/server/lib/routing/iuliia/worker-client.ts": [1, "no user code: OpenChamber's own program"],
  "packages/web/server/lib/scheduled-tasks/process-instance.ts": [3, "no user code: system tool with fixed arguments"],
  "packages/web/server/lib/self-update/openchamber-routes.ts": [3, "needs the password: OpenChamber itself"],
  "packages/web/server/lib/self-update/release-lock.ts": [1, "no user code: system tool with fixed arguments"],
  "packages/web/server/lib/self-update/retained-release.ts": [1, "no user code: system tool with fixed arguments"],
  "packages/web/server/lib/self-update/systemd-install.ts": [2, "no user code: system tool with fixed arguments"],
  "packages/web/server/lib/spaces/code-in-bait.ts": [2, "no user code: test bait, never in a running server"],
  "packages/web/server/lib/spaces/places/ssh-connections.ts": [5, "cleaned"],
  "packages/web/server/lib/spaces/run-command.ts": [4, "cleaned"],
  "packages/web/server/lib/tailscale-tunnel.ts": [2, "cleaned"],
  "packages/web/server/lib/terminal/runtime.ts": [1, "cleaned"],
  "packages/web/server/lib/terminal/shells.ts": [1, "cleaned"],
  "packages/web/server/lib/terminal/shutdown.ts": [1, "no user code: system tool with fixed arguments"],
  "packages/web/server/lib/tts/capability-runtime.ts": [1, "no user code: system tool with fixed arguments"],
  "packages/web/server/lib/tts/routes.ts": [1, "no user code: system tool with fixed arguments"],
  "packages/web/server/lib/workflows/process-owner.ts": [2, "no user code: system tool with fixed arguments"],
  "packages/web/server/runtime.ts": [0, "passes spawn to modules listed here"],
};

export const processLaunchDecidedRule = defineRule({
  meta: {
    type: "problem",
    docs: {
      description: "Every process the server or the desktop app starts has a decision about the interface password.",
    },
    messages: {
      undecided:
        "{{file}} starts processes at {{found}} places (lines {{lines}}) and the list in tools/oxlint/openchamber/rules/process-launch-decided.ts says {{listed}}. A child that can run user or repository code must not inherit OPENCHAMBER_UI_PASSWORD: give it an environment from packages/web/server/lib/ui-auth/password-env.ts after the last overlay, then record the new count.",
    },
  },
  createOnce(context) {
    let file = "";
    let launchers = new Set<string>();
    let namespaces = new Set<string>();
    let cleaned = new Set<string>();
    let found: ESTree.Node[] = [];
    let native = false;
    const isLauncher = (node: ESTree.Node | null | undefined): boolean => {
      if (!node) return false;
      if (node.type === "Identifier") return launchers.has(node.name) && !cleaned.has(node.name);
      if (node.type === "LogicalExpression") return isLauncher(node.left) || isLauncher(node.right);
      if (node.type === "CallExpression" && node.callee.type === "Identifier" && node.callee.name === "promisify") {
        const [target] = node.arguments;
        return target?.type === "Identifier" && (target.name === "exec" || isLauncher(target));
      }
      return false;
    };
    const isNativeImport = (node: ESTree.Node | null | undefined) => {
      const source = node?.type === "AwaitExpression" ? node.argument : node;
      return source?.type === "ImportExpression" && source.source.type === "Literal" && NATIVE.has(String(source.source.value));
    };
    return {
      before() {
        const match = SCOPE.exec(context.filename.replaceAll("\\", "/"));
        if (!match || isTestFile(context.filename) || context.filename.endsWith(".d.ts")) return false;
        file = match[1] ?? "";
        launchers = new Set([...LAUNCHERS, ...INJECTED]);
        namespaces = new Set();
        cleaned = new Set();
        found = [];
        native = false;
      },
      ImportDeclaration(node) {
        const source = String(node.source.value);
        for (const specifier of node.specifiers) {
          if (CLEANED_MODULES.test(source)) cleaned.add(specifier.local.name);
          else if (!NATIVE.has(source) || node.importKind === "type" || (specifier.type === "ImportSpecifier" && specifier.importKind === "type")) continue;
          else {
            native = true;
            if (specifier.type === "ImportSpecifier") launchers.add(specifier.local.name);
            else namespaces.add(specifier.local.name);
          }
        }
      },
      VariableDeclarator(node) {
        const { id, init } = node;
        if (id.type === "Identifier") {
          if (isLauncher(init)) launchers.add(id.name);
          return;
        }
        if (id.type !== "ObjectPattern" || !isNativeImport(init)) return;
        for (const property of id.properties) {
          if (property.type === "Property" && property.value.type === "Identifier") launchers.add(property.value.name);
        }
      },
      AssignmentPattern(node) {
        if (node.left.type === "Identifier" && isLauncher(node.right)) launchers.add(node.left.name);
      },
      CallExpression(node) {
        const { callee } = node;
        if (callee.type === "Identifier" || callee.type === "CallExpression") {
          if (isLauncher(callee)) found.push(node);
          return;
        }
        if (callee.type !== "MemberExpression" || callee.computed || callee.property.type !== "Identifier") return;
        const owner = callee.object.type === "Identifier" ? callee.object.name : "";
        const name = callee.property.name;
        if (MEMBERS.has(name) || (owner === "utilityProcess" && name === "fork") || (namespaces.has(owner) && (name === "exec" || name === "fork"))) found.push(node);
      },
      "Program:exit"(node) {
        const decided = DECIDED[file];
        const listed = decided?.[0] ?? 0;
        if (found.length === listed && (decided || !native)) return;
        const lines = found.map((launch) => context.sourceCode.getLocFromIndex(launch.range[0]).line).join(", ");
        context.report({ node, messageId: "undecided", data: { file, found: found.length, listed, lines } });
      },
    };
  },
});
