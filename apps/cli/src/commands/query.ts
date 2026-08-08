/**
 * `rie query '<expr>'` (docs/08-CLI/Commands.md): the bounded DSL over
 * GraphQuery primitives — never raw SQL. Usage errors (bad expressions)
 * exit 2; resolution failures exit 1.
 */
import { resolve } from "node:path";
import { EXIT_CODES } from "@ri-engine/rie-contracts";
import { createGraphQuery, executeQuery, type ParsedQuery, parseQuery } from "@ri-engine/rie-plugin-host";
import { takeOption } from "./common.js";
import { openFreshStore } from "./fresh.js";

export async function runQueryCommand(args: string[]): Promise<number> {
  const rest = [...args];
  const cwdOverride = takeOption(rest, "-C", "--cwd");
  const asJson = rest.includes("--json");
  const noScan = rest.includes("--no-scan");
  const expr = rest.find((a) => !a.startsWith("-"));
  if (expr === undefined) {
    process.stderr.write("rie query: missing <expr>\n");
    return EXIT_CODES.usageError;
  }

  let parsed: ParsedQuery;
  try {
    parsed = parseQuery(expr);
  } catch (error) {
    process.stderr.write(`rie query: ${error instanceof Error ? error.message : String(error)}\n`);
    return EXIT_CODES.usageError;
  }

  const targetPath = resolve(cwdOverride ?? process.cwd(), ".");
  const fresh = await openFreshStore(targetPath, { noScan });
  try {
    const result = await executeQuery(createGraphQuery(fresh.store), parsed);
    if (asJson) {
      process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    } else {
      if (result.warning !== undefined) process.stderr.write(`warning: ${result.warning}\n`);
      const nodes = result.nodes ?? [];
      if (nodes.length === 0) process.stdout.write("(no results)\n");
      for (const node of nodes) {
        process.stdout.write(
          `${(node.qname ?? node.name ?? node.id).padEnd(40)} ${(node.kind ?? node.label).padEnd(12)} ${node.id}\n`,
        );
      }
      if (result.truncated) {
        process.stderr.write(`… results truncated at ${nodes.length}; refine the query\n`);
      }
    }
    return EXIT_CODES.success;
  } catch (error) {
    process.stderr.write(`rie query: ${error instanceof Error ? error.message : String(error)}\n`);
    return EXIT_CODES.runtimeFailure;
  } finally {
    await fresh.close();
  }
}
