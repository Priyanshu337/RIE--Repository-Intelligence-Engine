/**
 * Parser/resolver noise on a mainstream Next.js stack (field report I14):
 * valid TSX with route groups + generics must not flag RIE1301; Sentry
 * convention files and tsconfig-aliased asset imports must resolve instead
 * of RIE1401/RIE1402.
 */
import { cp, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defaultLanguages } from "@ri-engine/rie-lang-typescript";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runScan } from "../src/index.js";
import type { ScanResult } from "../src/index.js";

const FIXTURE_SRC = join(
  dirname(fileURLToPath(import.meta.url)),
  "..", "..", "..", "fixtures", "nextjs-noise",
);

let root: string;
let result: ScanResult;

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "rie-nextjs-noise-"));
  await cp(FIXTURE_SRC, root, { recursive: true });
  result = await runScan({ path: root, languages: defaultLanguages });
}, 60_000);

afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});

describe("Next.js noise fixtures", () => {
  it("parses route-group TSX with generics without RIE1301", () => {
    const partialParses = result.report.diagnostics.filter((d) => d.code === "RIE1301");
    expect(partialParses).toEqual([]);
  });

  it("resolves Sentry convention imports without RIE1401", () => {
    const unresolved = result.report.diagnostics.filter(
      (d) => d.code === "RIE1401" && d.message.includes("sentry"),
    );
    expect(unresolved).toEqual([]);
    const importEdges = result.graph.edges.filter(
      (e) => e.type === "IMPORTS" && e.src === "mod:instrumentation.ts",
    );
    const targets = importEdges.map((e) => e.dst).sort();
    expect(targets).toContain("mod:sentry.client.config.ts");
    expect(targets).toContain("mod:sentry.server.config.ts");
    expect(targets).toContain("mod:sentry.edge.config.ts");
  });

  it("resolves @/ tsconfig-aliased asset imports without RIE1402", () => {
    const bareImports = result.report.diagnostics.filter(
      (d) => d.code === "RIE1402" && d.message.includes("globals.css"),
    );
    expect(bareImports).toEqual([]);
  });
});
