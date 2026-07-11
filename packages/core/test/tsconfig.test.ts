/**
 * tsconfig paths/baseUrl resolution (docs/09-Implementation/DevelopmentPlan.md
 * Phase 2: "import resolution (relative, workspace, tsconfig paths)").
 */
import type { FileFacts, Span } from "@rie/contracts";
import { describe, expect, test } from "vitest";
import { linkImports } from "../src/pipeline/link.js";
import { parseTsconfigAliases, resolveAlias } from "../src/pipeline/tsconfig.js";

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

const FAKE_LANGS = [
  {
    id: "fake",
    displayName: "Fake",
    extensions: [".ts"],
    grammarVersion: "fake@1",
    createAnalyzer: () => {
      throw new Error("not used");
    },
  },
];

describe("parseTsconfigAliases", () => {
  test("parses paths and baseUrl through JSONC comments and trailing commas", () => {
    const jsonc = `{
      // project config
      "compilerOptions": {
        "baseUrl": ".", /* root */
        "paths": {
          "@models/*": ["src/models/*"],
          "@app": ["src/app.ts"], // exact alias
        },
      },
    }`;
    const aliases = parseTsconfigAliases(jsonc);
    expect(aliases?.baseUrl).toBe(".");
    expect(aliases?.patterns).toHaveLength(2);
  });

  test("string contents are never mistaken for comments", () => {
    const jsonc = `{"compilerOptions":{"baseUrl":".","paths":{"http://x/*":["src/weird//*"]}}}`;
    const aliases = parseTsconfigAliases(jsonc);
    expect(aliases?.patterns[0]?.targets).toEqual(["src/weird//*"]);
  });

  test("returns undefined when there is nothing to resolve with", () => {
    expect(parseTsconfigAliases(`{"compilerOptions":{"strict":true}}`)).toBeUndefined();
    expect(parseTsconfigAliases("{ not json")).toBeUndefined();
  });
});

describe("resolveAlias", () => {
  const aliases = parseTsconfigAliases(
    `{"compilerOptions":{"baseUrl":".","paths":{
      "@models/*": ["src/models/*"],
      "@models/deep/*": ["src/models/deep/*"],
      "@app": ["src/app.ts"]
    }}}`,
  );

  test("wildcard patterns substitute the matched segment", () => {
    expect(resolveAlias("@models/user", aliases)).toContain("src/models/user");
  });

  test("longest pattern prefix wins", () => {
    expect(resolveAlias("@models/deep/thing", aliases)?.[0]).toBe("src/models/deep/thing");
  });

  test("exact aliases map directly; baseUrl catches plain non-relative specifiers", () => {
    expect(resolveAlias("@app", aliases)).toContain("src/app.ts");
    expect(resolveAlias("src/util/logger", aliases)).toContain("src/util/logger");
  });

  test("unmatched specifiers resolve to nothing without baseUrl", () => {
    const noBase = parseTsconfigAliases(`{"compilerOptions":{"paths":{"@x/*":["src/x/*"]}}}`);
    expect(resolveAlias("lodash", noBase)).toEqual([]);
  });
});

describe("linkImports with aliases", () => {
  test("alias imports resolve to modules and are excluded from package linking", () => {
    const aliases = parseTsconfigAliases(
      `{"compilerOptions":{"baseUrl":".","paths":{"@util/*":["src/util/*"]}}}`,
    );
    const map = new Map([
      ["src/main.ts", facts("src/main.ts", ["@util/logger", "lodash"])],
      ["src/util/logger.ts", facts("src/util/logger.ts", [])],
    ]);

    const result = linkImports(map, FAKE_LANGS, aliases);
    expect(result.resolved).toHaveLength(1);
    expect(result.resolved[0]).toMatchObject({
      importerPath: "src/main.ts",
      targetPath: "src/util/logger.ts",
      specifier: "@util/logger",
    });
    // resolved alias specifiers are recorded so package linking skips them
    expect(result.resolvedSpecifiers.has(JSON.stringify(["src/main.ts", "@util/logger"]))).toBe(
      true,
    );
    expect(result.resolvedSpecifiers.has(JSON.stringify(["src/main.ts", "lodash"]))).toBe(false);
    // no diagnostic for the alias; lodash is left for the package linker
    expect(result.diagnostics).toEqual([]);
  });
});
