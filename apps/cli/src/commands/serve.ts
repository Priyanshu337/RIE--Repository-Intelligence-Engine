/**
 * `rie serve --mcp [path]` (ADR-012): freshness-ensured MCP stdio server
 * over the persisted graph.
 */
import { EXIT_CODES } from "@rie/contracts";
import { serveMcp } from "../mcp/server.js";
import { parseTargetArgs } from "./common.js";
import { openFreshStore } from "./fresh.js";

export async function runServeCommand(args: string[], engineVersion: string): Promise<number> {
  if (!args.includes("--mcp")) {
    process.stderr.write("rie serve: only --mcp is supported (ADR-012; HTTP is deferred)\n");
    return EXIT_CODES.usageError;
  }
  const noScan = args.includes("--no-scan");
  const { targetPath } = parseTargetArgs(args.filter((a) => a !== "--mcp" && a !== "--no-scan"));

  const fresh = await openFreshStore(targetPath, { noScan });
  try {
    await serveMcp(fresh.store, engineVersion);
    return EXIT_CODES.success;
  } finally {
    await fresh.close();
  }
}
