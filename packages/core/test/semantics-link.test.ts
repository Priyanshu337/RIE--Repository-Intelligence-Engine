/**
 * Semantic-linker unit tests over hand-built FileFacts — one describe per
 * resolver (Milestones.md M2 convention), no tree-sitter involved.
 */
import type { FileFacts, Span, SymbolFact } from "@priyanshu-dev0104/rie-contracts";
import { describe, expect, test } from "vitest";
import { linkImports } from "../src/pipeline/link.js";
import { linkSemantics } from "../src/pipeline/semantics.js";

const SPAN: Span = { startLine: 1, startCol: 1, endLine: 1, endCol: 10 };

function sym(
  qualifiedName: string,
  kind: SymbolFact["kind"],
  extra: Partial<SymbolFact> = {},
): SymbolFact {
  const name = qualifiedName.split(".").at(-1) ?? qualifiedName;
  const memberOf = qualifiedName.includes(".")
    ? qualifiedName.slice(0, qualifiedName.lastIndexOf("."))
    : undefined;
  return {
    name,
    qualifiedName,
    kind,
    visibility: "public",
    exported: !qualifiedName.includes("."),
    span: SPAN,
    ...(memberOf !== undefined ? { memberOf } : {}),
    ...extra,
  };
}

function facts(path: string, partial: Partial<FileFacts>): FileFacts {
  return {
    path,
    languageId: "fake",
    parseStatus: "ok",
    loc: 1,
    symbols: [],
    imports: [],
    reExports: [],
    calls: [],
    heritage: [],
    references: [],
    diagnostics: [],
    ...partial,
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

function link(all: FileFacts[]) {
  const map = new Map(all.map((f) => [f.path, f]));
  const imports = linkImports(map, FAKE_LANGS);
  return linkSemantics(map, imports.resolved);
}

function findLink(
  links: ReturnType<typeof linkSemantics>["links"],
  type: string,
  srcQ: string,
  dstQ: string,
) {
  return links.find(
    (l) =>
      l.type === type && l.srcSymbol.qualifiedName === srcQ && l.dstSymbol.qualifiedName === dstQ,
  );
}

describe("call resolution", () => {
  test("resolves a call to a local top-level function with confidence 1", () => {
    const { links } = link([
      facts("a.ts", {
        symbols: [sym("outer", "function"), sym("helper", "function")],
        calls: [{ caller: "outer", callee: "helper", kind: "call", span: SPAN }],
      }),
    ]);
    const found = findLink(links, "CALLS", "outer", "helper");
    expect(found).toBeDefined();
    expect(found?.confidence).toBeUndefined(); // full confidence carries no confidence prop
    expect(found?.dstModule).toBe("a.ts");
  });

  test("resolves a call through a named import (with alias)", () => {
    const { links } = link([
      facts("a.ts", {
        symbols: [sym("run", "function")],
        imports: [
          {
            specifier: "./b",
            importKind: "named",
            span: SPAN,
            bindings: [{ local: "h", imported: "helper" }],
          },
        ],
        calls: [{ caller: "run", callee: "h", kind: "call", span: SPAN }],
      }),
      facts("b.ts", { symbols: [sym("helper", "function")] }),
    ]);
    expect(findLink(links, "CALLS", "run", "helper")?.dstModule).toBe("b.ts");
  });

  test("resolves through a re-export chain, including export *", () => {
    const { links } = link([
      facts("a.ts", {
        symbols: [sym("run", "function")],
        imports: [
          {
            specifier: "./index",
            importKind: "named",
            span: SPAN,
            bindings: [{ local: "deep", imported: "deep" }],
          },
        ],
        calls: [{ caller: "run", callee: "deep", kind: "call", span: SPAN }],
      }),
      facts("index.ts", { reExports: [{ specifier: "./mid", span: SPAN }] }), // export *
      facts("mid.ts", { reExports: [{ specifier: "./impl", names: ["deep"], span: SPAN }] }),
      facts("impl.ts", { symbols: [sym("deep", "function")] }),
    ]);
    expect(findLink(links, "CALLS", "run", "deep")?.dstModule).toBe("impl.ts");
  });

  test("this.method resolves within the caller's class", () => {
    const { links } = link([
      facts("a.ts", {
        symbols: [
          sym("Auth", "class"),
          sym("Auth.login", "method"),
          sym("Auth.validate", "method"),
        ],
        calls: [{ caller: "Auth.login", callee: "this.validate", kind: "call", span: SPAN }],
      }),
    ]);
    const found = findLink(links, "CALLS", "Auth.login", "Auth.validate");
    expect(found?.confidence).toBeCloseTo(0.95);
  });

  test("namespace member calls resolve through the namespace import", () => {
    const { links } = link([
      facts("a.ts", {
        symbols: [sym("run", "function")],
        imports: [
          {
            specifier: "./util",
            importKind: "namespace",
            span: SPAN,
            bindings: [{ local: "u", imported: "*" }],
          },
        ],
        calls: [{ caller: "run", callee: "u.helper", kind: "call", span: SPAN }],
      }),
      facts("util.ts", { symbols: [sym("helper", "function")] }),
    ]);
    const found = findLink(links, "CALLS", "run", "helper");
    expect(found?.dstModule).toBe("util.ts");
    expect(found?.confidence).toBeCloseTo(0.9);
  });

  test("receiver.method falls back to a unique matching method across imported modules", () => {
    const { links } = link([
      facts("a.ts", {
        symbols: [sym("App", "class"), sym("App.run", "method")],
        imports: [
          {
            specifier: "./logger",
            importKind: "named",
            span: SPAN,
            bindings: [{ local: "Logger", imported: "Logger" }],
          },
        ],
        calls: [{ caller: "App.run", callee: "this.log.info", kind: "call", span: SPAN }],
      }),
      facts("logger.ts", { symbols: [sym("Logger", "class"), sym("Logger.info", "method")] }),
    ]);
    const found = findLink(links, "CALLS", "App.run", "Logger.info");
    expect(found?.confidence).toBeCloseTo(0.7);
  });

  test("ambiguous method names are skipped, never guessed", () => {
    const { links } = link([
      facts("a.ts", {
        symbols: [sym("App", "class"), sym("App.run", "method")],
        imports: [
          {
            specifier: "./x",
            importKind: "named",
            span: SPAN,
            bindings: [{ local: "X", imported: "X" }],
          },
          {
            specifier: "./y",
            importKind: "named",
            span: SPAN,
            bindings: [{ local: "Y", imported: "Y" }],
          },
        ],
        calls: [{ caller: "App.run", callee: "this.thing.go", kind: "call", span: SPAN }],
      }),
      facts("x.ts", { symbols: [sym("X", "class"), sym("X.go", "method")] }),
      facts("y.ts", { symbols: [sym("Y", "class"), sym("Y.go", "method")] }),
    ]);
    expect(links.filter((l) => l.type === "CALLS")).toHaveLength(0);
  });

  test("unknown receivers (globals like console) never produce edges", () => {
    const { links } = link([
      facts("a.ts", {
        symbols: [sym("Logger", "class"), sym("Logger.warn", "method")],
        calls: [{ caller: "Logger.warn", callee: "console.warn", kind: "call", span: SPAN }],
      }),
    ]);
    expect(links).toHaveLength(0);
  });

  test("module-level calls are skipped (CALLS is Symbol→Symbol)", () => {
    const { links } = link([
      facts("a.ts", {
        symbols: [sym("helper", "function")],
        calls: [{ callee: "helper", kind: "call", span: SPAN }],
      }),
    ]);
    expect(links).toHaveLength(0);
  });
});

describe("instantiation resolution", () => {
  test("new X() over an import becomes INSTANTIATES to the class", () => {
    const { links } = link([
      facts("a.ts", {
        symbols: [sym("make", "function")],
        imports: [
          {
            specifier: "./b",
            importKind: "named",
            span: SPAN,
            bindings: [{ local: "Thing", imported: "Thing" }],
          },
        ],
        calls: [{ caller: "make", callee: "Thing", kind: "new", span: SPAN }],
      }),
      facts("b.ts", { symbols: [sym("Thing", "class")] }),
    ]);
    expect(findLink(links, "INSTANTIATES", "make", "Thing")).toBeDefined();
  });

  test("new over a non-class target is skipped", () => {
    const { links } = link([
      facts("a.ts", {
        symbols: [sym("make", "function"), sym("notAClass", "constant")],
        calls: [{ caller: "make", callee: "notAClass", kind: "new", span: SPAN }],
      }),
    ]);
    expect(links).toHaveLength(0);
  });
});

describe("heritage resolution", () => {
  test("extends and implements resolve locally and across imports", () => {
    const { links } = link([
      facts("a.ts", {
        symbols: [sym("Account", "class"), sym("Local", "interface")],
        imports: [
          {
            specifier: "./base",
            importKind: "named",
            span: SPAN,
            bindings: [{ local: "Entity", imported: "Entity" }],
          },
        ],
        heritage: [
          { symbol: "Account", clause: "extends", target: "Entity", span: SPAN },
          { symbol: "Account", clause: "implements", target: "Local", span: SPAN },
        ],
      }),
      facts("base.ts", { symbols: [sym("Entity", "class")] }),
    ]);
    expect(findLink(links, "EXTENDS", "Account", "Entity")?.dstModule).toBe("base.ts");
    expect(findLink(links, "IMPLEMENTS", "Account", "Local")?.dstModule).toBe("a.ts");
  });

  test("unresolvable heritage targets are skipped (extends Error)", () => {
    const { links } = link([
      facts("a.ts", {
        symbols: [sym("MyError", "class")],
        heritage: [{ symbol: "MyError", clause: "extends", target: "Error", span: SPAN }],
      }),
    ]);
    expect(links).toHaveLength(0);
  });
});

describe("reference resolution", () => {
  test("imported-name references resolve to the exported symbol", () => {
    const { links } = link([
      facts("a.ts", {
        symbols: [sym("greet", "function")],
        imports: [
          {
            specifier: "./user",
            importKind: "typeOnly",
            span: SPAN,
            bindings: [{ local: "User", imported: "User" }],
          },
        ],
        references: [{ context: "greet", name: "User", span: SPAN }],
      }),
      facts("user.ts", { symbols: [sym("User", "interface")] }),
    ]);
    const found = findLink(links, "REFERENCES", "greet", "User");
    expect(found?.dstModule).toBe("user.ts");
  });
});

describe("determinism", () => {
  test("link output order is stable regardless of input map order", () => {
    const a = facts("a.ts", {
      symbols: [sym("f", "function"), sym("g", "function")],
      calls: [
        { caller: "f", callee: "g", kind: "call", span: SPAN },
        { caller: "g", callee: "f", kind: "call", span: SPAN },
      ],
    });
    const b = facts("b.ts", {
      symbols: [sym("h", "function")],
      imports: [
        {
          specifier: "./a",
          importKind: "named",
          span: SPAN,
          bindings: [{ local: "f", imported: "f" }],
        },
      ],
      calls: [{ caller: "h", callee: "f", kind: "call", span: SPAN }],
    });
    const one = link([a, b]).links.map(
      (l) => `${l.type}:${l.srcSymbol.qualifiedName}->${l.dstSymbol.qualifiedName}`,
    );
    const two = link([b, a]).links.map(
      (l) => `${l.type}:${l.srcSymbol.qualifiedName}->${l.dstSymbol.qualifiedName}`,
    );
    expect(one).toEqual(two);
  });
});
