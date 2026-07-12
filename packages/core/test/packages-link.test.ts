/**
 * Bare-import → Package resolution (docs/06-Pipeline/GraphBuilder.md
 * §Manifest integration): node builtins, workspace-internal packages, and
 * manifest-declared externals; undeclared bare imports are diagnostics.
 */
import type { FileFacts, Span } from "@priyanshu-dev0104/rie-contracts";
import { describe, expect, test } from "vitest";
import { linkPackages } from "../src/pipeline/packages.js";

const SPAN: Span = { startLine: 1, startCol: 1, endLine: 1, endCol: 10 };

function facts(path: string, specifiers: string[]): FileFacts {
  return {
    path,
    languageId: "fake",
    parseStatus: "ok",
    loc: 1,
    symbols: [],
    imports: specifiers.map((specifier) => ({ specifier, importKind: "named", span: SPAN })),
    reExports: [],
    calls: [],
    heritage: [],
    references: [],
    diagnostics: [],
  };
}

const MANIFESTS = [
  { path: "package.json", name: "root", dependencies: { lodash: "^4.17.21" } },
  { path: "packages/contracts/package.json", name: "@priyanshu-dev0104/rie-contracts", dependencies: {} },
];

describe("linkPackages", () => {
  test("node builtins become internal Packages with the node: prefix normalized", () => {
    const result = linkPackages(
      new Map([["a.ts", facts("a.ts", ["node:crypto", "path"])]]),
      MANIFESTS,
    );

    const names = result.packages.map((p) => p.name).sort();
    expect(names).toEqual(["node:crypto", "node:path"]);
    expect(result.packages.every((p) => p.external === false && p.ecosystem === "node")).toBe(true);
    expect(result.imports).toHaveLength(2);
    expect(result.diagnostics).toEqual([]);
  });

  test("workspace-internal package names resolve via discovered manifests", () => {
    const result = linkPackages(new Map([["a.ts", facts("a.ts", ["@priyanshu-dev0104/rie-contracts"])]]), MANIFESTS);

    expect(result.packages).toEqual([
      expect.objectContaining({
        name: "@priyanshu-dev0104/rie-contracts",
        external: false,
        manifestPath: "packages/contracts/package.json",
      }),
    ]);
  });

  test("declared externals carry the declared version range; subpaths map to the package", () => {
    const result = linkPackages(new Map([["a.ts", facts("a.ts", ["lodash/merge"])]]), MANIFESTS);

    expect(result.packages).toEqual([
      expect.objectContaining({ name: "lodash", external: true, version: "^4.17.21" }),
    ]);
    expect(result.imports[0]).toMatchObject({ packageName: "lodash", specifier: "lodash/merge" });
  });

  test("undeclared bare imports are info diagnostics, never fabricated packages", () => {
    const result = linkPackages(new Map([["a.ts", facts("a.ts", ["mystery-pkg"])]]), MANIFESTS);

    expect(result.packages).toEqual([]);
    expect(result.imports).toEqual([]);
    expect(result.diagnostics).toEqual([
      expect.objectContaining({ code: "RIE1402", severity: "info", file: "a.ts" }),
    ]);
  });

  test("duplicate imports of one package collapse; packages are unique and sorted", () => {
    const result = linkPackages(
      new Map([
        ["a.ts", facts("a.ts", ["lodash", "lodash/fp"])],
        ["b.ts", facts("b.ts", ["lodash"])],
      ]),
      MANIFESTS,
    );

    expect(result.packages).toHaveLength(1);
    expect(result.imports).toHaveLength(2); // one per importer
    expect(result.imports.map((i) => i.importerPath)).toEqual(["a.ts", "b.ts"]);
  });
});
