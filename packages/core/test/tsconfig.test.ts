/**
 * tsconfig paths/baseUrl resolution (docs/09-Implementation/DevelopmentPlan.md
 * Phase 2: "import resolution (relative, workspace, tsconfig paths)").
 */
import type { FileFacts, Span } from "@priyanshu-dev0104/rie-contracts";
import { describe, expect, test } from "vitest";
import { linkImports } from "../src/pipeline/link.js";
import {
  aliasesForPath,
  buildTsconfigIndex,
  hashTsconfigIndex,
  parseTsconfigAliases,
  parseTsconfigFile,
  resolveAlias,
  resolveTsconfigAliases,
  type TsconfigIndex,
  type TsconfigReader,
} from "../src/pipeline/tsconfig.js";

/** in-memory reader over scan-root-relative (possibly ../-escaping) paths */
function reader(files: Record<string, string>): TsconfigReader {
  return async (rel) => files[rel];
}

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
    // if "//" inside the strings were stripped as a comment, the JSON would
    // not parse at all; targets are stored normalized since pre-rebasing
    const jsonc = `{"compilerOptions":{"baseUrl":".","paths":{"http://x/*":["src/weird//*"]}}}`;
    const aliases = parseTsconfigAliases(jsonc);
    expect(aliases?.patterns[0]?.targets).toEqual(["src/weird/*"]);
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

describe("resolveAlias parity locks (pre-rebased tables)", () => {
  test("baseUrl-relative targets and bare-specifier fallthrough behave as before", () => {
    const aliases = parseTsconfigAliases(
      `{"compilerOptions":{"baseUrl":"sub","paths":{"@x/*":["lib/*"]}}}`,
    );
    expect(resolveAlias("@x/y", aliases)).toContain("sub/lib/y");
    expect(resolveAlias("util/log", aliases)).toContain("sub/util/log");
  });
});

describe("parseTsconfigFile", () => {
  test("extracts extends (string and array), baseUrl, and paths through JSONC", () => {
    const single = parseTsconfigFile(
      `{"extends":"../base.json","compilerOptions":{"baseUrl":".", /* c */ "paths":{"@a/*":["a/*"],}}}`,
    );
    expect(single?.extends).toEqual(["../base.json"]);
    expect(single?.baseUrl).toBe(".");
    expect(single?.paths).toEqual({ "@a/*": ["a/*"] });

    const multi = parseTsconfigFile(`{"extends":["./a.json","./b.json"]}`);
    expect(multi?.extends).toEqual(["./a.json", "./b.json"]);
  });

  test("returns undefined on unparsable input", () => {
    expect(parseTsconfigFile("{ nope")).toBeUndefined();
  });
});

describe("resolveTsconfigAliases", () => {
  test("targets are pre-rebased against the declaring config's directory", async () => {
    const read = reader({
      "apps/web/tsconfig.json": `{"compilerOptions":{"paths":{"@/*":["./src/*"]}}}`,
    });
    const aliases = await resolveTsconfigAliases("apps/web/tsconfig.json", read);
    expect(aliases?.patterns[0]?.targets).toEqual(["apps/web/src/*"]);
    expect(resolveAlias("@/lib", aliases ?? undefined)).toContain("apps/web/src/lib");
  });

  test("child paths override parent paths wholesale", async () => {
    const read = reader({
      "tsconfig.base.json": `{"compilerOptions":{"paths":{"@shared/*":["./shared/*"]}}}`,
      "apps/web/tsconfig.json": `{"extends":"../../tsconfig.base.json","compilerOptions":{"paths":{"@/*":["./src/*"]}}}`,
    });
    const aliases = await resolveTsconfigAliases("apps/web/tsconfig.json", read);
    expect(aliases?.patterns).toHaveLength(1);
    expect(aliases?.patterns[0]?.prefix).toBe("@/");
    expect(aliases?.patterns[0]?.targets).toEqual(["apps/web/src/*"]);
  });

  test("inherited paths resolve relative to the config that declared them", async () => {
    const read = reader({
      "tsconfig.base.json": `{"compilerOptions":{"paths":{"@shared/*":["./shared/*"]}}}`,
      "apps/web/tsconfig.json": `{"extends":"../../tsconfig.base.json"}`,
    });
    const aliases = await resolveTsconfigAliases("apps/web/tsconfig.json", read);
    expect(aliases?.patterns[0]?.targets).toEqual(["shared/*"]);
  });

  test("a baseUrl declared in the chain rebases paths declared elsewhere (TS semantics)", async () => {
    const read = reader({
      "tsconfig.base.json": `{"compilerOptions":{"baseUrl":"src"}}`,
      "apps/web/tsconfig.json": `{"extends":"../../tsconfig.base.json","compilerOptions":{"paths":{"@m/*":["models/*"]}}}`,
    });
    const aliases = await resolveTsconfigAliases("apps/web/tsconfig.json", read);
    expect(aliases?.patterns[0]?.targets).toEqual(["src/models/*"]);
    // the effective baseUrl also serves the bare-specifier fallthrough
    expect(resolveAlias("util/log", aliases ?? undefined)).toContain("src/util/log");
  });

  test("extends: cycles terminate with the child winning, missing/bare/absolute ignored", async () => {
    const read = reader({
      "a/tsconfig.json": `{"extends":"../b/tsconfig.json","compilerOptions":{"paths":{"@a/*":["a/*"]}}}`,
      "b/tsconfig.json": `{"extends":"../a/tsconfig.json","compilerOptions":{"paths":{"@b/*":["b/*"]}}}`,
      "c/tsconfig.json": `{"extends":["./missing.json","@tsconfig/node20","/abs/tsconfig.json"],"compilerOptions":{"paths":{"@c/*":["c/*"]}}}`,
    });
    const cyclic = await resolveTsconfigAliases("a/tsconfig.json", read);
    expect(cyclic?.patterns[0]?.prefix).toBe("@a/");
    const survivor = await resolveTsconfigAliases("c/tsconfig.json", read);
    expect(survivor?.patterns[0]?.targets).toEqual(["c/c/*"]);
  });

  test("extends without .json resolves to the .json file; array entries: later wins", async () => {
    const read = reader({
      "tsconfig.one.json": `{"compilerOptions":{"paths":{"@one/*":["./one/*"]}}}`,
      "tsconfig.two.json": `{"compilerOptions":{"paths":{"@two/*":["./two/*"]}}}`,
      "tsconfig.json": `{"extends":["./tsconfig.one","./tsconfig.two"]}`,
    });
    const aliases = await resolveTsconfigAliases("tsconfig.json", read);
    expect(aliases?.patterns).toHaveLength(1);
    expect(aliases?.patterns[0]?.prefix).toBe("@two/");
  });

  test("out-of-scan-root extends targets are read and rebased with ../ prefixes", async () => {
    const read = reader({
      "../shared/tsconfig.base.json": `{"compilerOptions":{"paths":{"@lib/*":["./lib/*"]}}}`,
      "tsconfig.json": `{"extends":"../shared/tsconfig.base.json"}`,
    });
    const aliases = await resolveTsconfigAliases("tsconfig.json", read);
    expect(aliases?.patterns[0]?.targets).toEqual(["../shared/lib/*"]);
  });

  test("null when the chain yields no aliases; null for unparsable governing configs", async () => {
    const read = reader({
      "tsconfig.json": `{"compilerOptions":{"strict":true}}`,
      "bad/tsconfig.json": "{ nope",
    });
    expect(await resolveTsconfigAliases("tsconfig.json", read)).toBeNull();
    expect(await resolveTsconfigAliases("bad/tsconfig.json", read)).toBeNull();
  });
});

describe("buildTsconfigIndex + aliasesForPath", () => {
  test("nearest-ancestor tsconfig governs wholesale, even when alias-less", async () => {
    const read = reader({
      "tsconfig.json": `{"compilerOptions":{"baseUrl":".","paths":{"@root/*":["./lib/*"]}}}`,
      "apps/web/tsconfig.json": `{"compilerOptions":{"paths":{"@/*":["./src/*"]}}}`,
      "apps/bare/tsconfig.json": `{"compilerOptions":{"strict":true}}`,
    });
    const index = await buildTsconfigIndex(
      [
        { path: "tsconfig.json" },
        { path: "apps/web/tsconfig.json" },
        { path: "apps/bare/tsconfig.json" },
        { path: "apps/web/src/x.ts" },
      ],
      read,
    );

    expect(aliasesForPath(index, "apps/web/src/x.ts")?.patterns[0]?.prefix).toBe("@/");
    expect(aliasesForPath(index, "packages/lib/y.ts")?.patterns[0]?.prefix).toBe("@root/");
    // governing but alias-less config stops the walk — no fallthrough to root
    expect(aliasesForPath(index, "apps/bare/src/y.ts")).toBeUndefined();
  });

  test("empty index resolves nothing", () => {
    const index: TsconfigIndex = new Map();
    expect(aliasesForPath(index, "src/a.ts")).toBeUndefined();
  });
});

describe("hashTsconfigIndex", () => {
  test("deterministic, and sensitive to targets, dirs, and baseUrl", async () => {
    const read1 = reader({
      "tsconfig.json": `{"compilerOptions":{"paths":{"@a/*":["./a/*"]}}}`,
    });
    const files = [{ path: "tsconfig.json" }];
    const a = hashTsconfigIndex(await buildTsconfigIndex(files, read1));
    const b = hashTsconfigIndex(await buildTsconfigIndex(files, read1));
    expect(a).toBe(b);

    const changedTarget = hashTsconfigIndex(
      await buildTsconfigIndex(
        files,
        reader({ "tsconfig.json": `{"compilerOptions":{"paths":{"@a/*":["./b/*"]}}}` }),
      ),
    );
    expect(changedTarget).not.toBe(a);

    const extraDir = hashTsconfigIndex(
      await buildTsconfigIndex(
        [...files, { path: "apps/web/tsconfig.json" }],
        reader({
          "tsconfig.json": `{"compilerOptions":{"paths":{"@a/*":["./a/*"]}}}`,
          "apps/web/tsconfig.json": `{"compilerOptions":{"strict":true}}`,
        }),
      ),
    );
    expect(extraDir).not.toBe(a);

    const withBase = hashTsconfigIndex(
      await buildTsconfigIndex(
        files,
        reader({
          "tsconfig.json": `{"compilerOptions":{"baseUrl":".","paths":{"@a/*":["./a/*"]}}}`,
        }),
      ),
    );
    expect(withBase).not.toBe(a);

    expect(hashTsconfigIndex(new Map())).toBe(hashTsconfigIndex(new Map()));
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

    const result = linkImports(map, FAKE_LANGS, () => aliases);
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

  test("each importer resolves against its own governing alias table", () => {
    const webAliases = parseTsconfigAliases(
      `{"compilerOptions":{"paths":{"@/*":["apps/web/src/*"]}}}`,
    );
    const libAliases = parseTsconfigAliases(
      `{"compilerOptions":{"paths":{"@models/*":["packages/lib/models/*"]}}}`,
    );
    const map = new Map([
      ["apps/web/src/page.ts", facts("apps/web/src/page.ts", ["@/lib"])],
      ["apps/web/src/lib.ts", facts("apps/web/src/lib.ts", [])],
      ["packages/lib/mod.ts", facts("packages/lib/mod.ts", ["@models/x"])],
      ["packages/lib/models/x.ts", facts("packages/lib/models/x.ts", [])],
    ]);

    const result = linkImports(map, FAKE_LANGS, (importer) =>
      importer.startsWith("apps/web/") ? webAliases : libAliases,
    );
    expect(result.resolved).toHaveLength(2);
    expect(result.resolved).toContainEqual(
      expect.objectContaining({
        importerPath: "apps/web/src/page.ts",
        targetPath: "apps/web/src/lib.ts",
      }),
    );
    expect(result.resolved).toContainEqual(
      expect.objectContaining({
        importerPath: "packages/lib/mod.ts",
        targetPath: "packages/lib/models/x.ts",
      }),
    );
    expect(result.resolvedSpecifiers.has(JSON.stringify(["apps/web/src/page.ts", "@/lib"]))).toBe(
      true,
    );
    expect(
      result.resolvedSpecifiers.has(JSON.stringify(["packages/lib/mod.ts", "@models/x"])),
    ).toBe(true);
  });
});
