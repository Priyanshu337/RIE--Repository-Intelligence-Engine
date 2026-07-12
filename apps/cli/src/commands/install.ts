/**
 * `rie install` / `rie uninstall` (ADR-012/ADR-013,
 * docs/08-CLI/AssistantIntegrations.md): the multi-platform assistant
 * installer over the declarative registry. Consent-first: writes require
 * --yes (or --dry-run to preview); every write is printed.
 */
import { homedir } from "node:os";
import { EXIT_CODES, type InstallScope } from "@priyanshu-dev0104/rie-contracts";
import {
  applyWrites,
  checkPlatform,
  type InstallDirs,
  isInstalled,
  planInstall,
  planUninstall,
} from "../install/engine.js";
import { PLATFORM_REGISTRY, platformById } from "../install/registry.js";
import { parseTargetArgs, takeAllOptions } from "./common.js";
import { readConfigFile } from "./config-file.js";

const CHECK_CODES = { missing: "RIE4001", stale: "RIE4002", tampered: "RIE4003" } as const;

function parseCommon(args: string[]) {
  const rest = [...args];
  const platformIds = takeAllOptions(rest, "--platform");
  const flags = {
    all: rest.includes("--all"),
    list: rest.includes("--list"),
    check: rest.includes("--check"),
    dryRun: rest.includes("--dry-run"),
    yes: rest.includes("--yes"),
    force: rest.includes("--force"),
    global: rest.includes("--global"),
  };
  const positional = rest.filter(
    (a) =>
      ![
        "--all",
        "--list",
        "--check",
        "--dry-run",
        "--yes",
        "--force",
        "--global",
        "--project",
      ].includes(a),
  );
  const { targetPath, asJson } = parseTargetArgs(positional);
  const scope: InstallScope = flags.global ? "global" : "project";
  const dirs: InstallDirs = { project: targetPath, global: homedir() };
  return { platformIds, flags, scope, dirs, asJson };
}

function resolvePlatforms(
  ids: string[],
  all: boolean,
): { platforms: typeof PLATFORM_REGISTRY } | { error: string } {
  if (all) return { platforms: PLATFORM_REGISTRY.filter((p) => p.tier === 1) };
  const platforms = [];
  for (const id of ids) {
    const descriptor = platformById(id);
    if (!descriptor) {
      return {
        error: `unknown platform "${id}" (known: ${PLATFORM_REGISTRY.map((p) => p.id).join(", ")})`,
      };
    }
    platforms.push(descriptor);
  }
  return { platforms };
}

const MCP_SNIPPET = `To register RIE with any MCP client, add:

  {
    "mcpServers": {
      "rie": { "command": "rie", "args": ["serve", "--mcp"] }
    }
  }

(rie serve --mcp exposes query_graph, get_node, get_neighbors, shortest_path, graph_stats, top_hubs)
`;

export async function runInstallCommand(args: string[]): Promise<number> {
  const { platformIds, flags, scope, dirs, asJson } = parseCommon(args);

  if (flags.list) {
    const rows = [];
    for (const platform of PLATFORM_REGISTRY) {
      rows.push({
        id: platform.id,
        displayName: platform.displayName,
        tier: platform.tier,
        scopes: platform.scopes,
        verifiedAgainst: platform.verifiedAgainst,
        installed: await isInstalled(platform, scope, dirs),
      });
    }
    if (asJson) process.stdout.write(`${JSON.stringify(rows, null, 2)}\n`);
    else
      for (const row of rows) {
        process.stdout.write(
          `${row.installed ? "✔" : " "} ${row.id.padEnd(14)} tier ${row.tier}  ${row.displayName}\n`,
        );
      }
    return EXIT_CODES.success;
  }

  if (flags.check) {
    let drift = 0;
    for (const platform of PLATFORM_REGISTRY) {
      const reports = await checkPlatform(platform, scope, dirs);
      const relevant = reports.filter(
        (r) => r.status !== "missing" || reports.some((x) => x.status === "ok"),
      );
      for (const report of relevant) {
        if (report.status === "ok") {
          process.stdout.write(`ok        ${platform.id.padEnd(14)} ${report.path}\n`);
        } else {
          drift++;
          process.stderr.write(
            `warning: [${CHECK_CODES[report.status]}] ${platform.id}: ${report.path} is ${report.status}\n`,
          );
        }
      }
    }
    if (drift > 0) {
      process.stderr.write(
        `rie install --check: ${drift} drifted surface(s) — repair with --force\n`,
      );
    }
    return EXIT_CODES.success;
  }

  const resolved = resolvePlatforms(platformIds, flags.all);
  if ("error" in resolved) {
    process.stderr.write(`rie install: ${resolved.error}\n`);
    return EXIT_CODES.usageError;
  }
  if (resolved.platforms.length === 0) {
    // no --platform/--all: fall back to committed team defaults (Configuration.md)
    const config = await readConfigFile(dirs.project);
    const fromConfig = resolvePlatforms(config.install?.platforms ?? [], false);
    if ("error" in fromConfig || fromConfig.platforms.length === 0) {
      process.stderr.write(
        "rie install: pass --platform <id> (repeatable), --all, --list, or --check (or set install.platforms in rie.config.json)\n",
      );
      return EXIT_CODES.usageError;
    }
    resolved.platforms.push(...fromConfig.platforms);
  }
  if (!flags.yes && !flags.dryRun) {
    process.stderr.write(
      "rie install: writes require --yes (or preview with --dry-run) — installs are consent-first\n",
    );
    return EXIT_CODES.usageError;
  }

  for (const platform of resolved.platforms) {
    if (!platform.scopes.includes(scope)) {
      process.stderr.write(`rie install: ${platform.id} does not support the ${scope} scope\n`);
      return EXIT_CODES.usageError;
    }
    if (platform.files.length === 0) {
      process.stdout.write(MCP_SNIPPET);
      continue;
    }
    const writes = await planInstall(platform, scope, dirs);
    for (const write of writes) {
      process.stderr.write(`${write.action.padEnd(9)} [${platform.id}] ${write.path}\n`);
    }
    if (!flags.dryRun) await applyWrites(writes);
  }
  if (!flags.dryRun) {
    process.stderr.write(
      `rie install: done — verify with \`rie install --check\`, reverse with \`rie uninstall\`\n`,
    );
  }
  return EXIT_CODES.success;
}

export async function runUninstallCommand(args: string[]): Promise<number> {
  const { platformIds, flags, scope, dirs } = parseCommon(args);
  const resolved = resolvePlatforms(platformIds, flags.all);
  if ("error" in resolved) {
    process.stderr.write(`rie uninstall: ${resolved.error}\n`);
    return EXIT_CODES.usageError;
  }
  if (resolved.platforms.length === 0) {
    process.stderr.write("rie uninstall: pass --platform <id> (repeatable) or --all\n");
    return EXIT_CODES.usageError;
  }
  if (!flags.yes && !flags.dryRun) {
    process.stderr.write("rie uninstall: writes require --yes (or preview with --dry-run)\n");
    return EXIT_CODES.usageError;
  }

  for (const platform of resolved.platforms) {
    const writes = await planUninstall(platform, scope, dirs);
    for (const write of writes) {
      process.stderr.write(`${write.action.padEnd(9)} [${platform.id}] ${write.path}\n`);
    }
    if (!flags.dryRun) await applyWrites(writes);
  }
  return EXIT_CODES.success;
}
