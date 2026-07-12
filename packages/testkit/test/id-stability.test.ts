/**
 * ID-stability contract tests (docs/09-Implementation/Milestones.md, M0).
 *
 * Node/edge ID derivation is locked here, before any pipeline code exists.
 * The incumbent tool's most persistent bug class is ID drift between
 * producers (ghost/duplicate nodes) — a single formula in @priyanshu-dev0104/rie-contracts
 * plus this contract test is the structural fix
 * (docs/09-Implementation/TestingStrategy.md).
 */
import { deriveEdgeId, deriveNodeId } from "@priyanshu-dev0104/rie-contracts";
import { describe, expect, test } from "vitest";

describe("node ID stability", () => {
  test("Repository: repo:<name>", () => {
    expect(deriveNodeId({ label: "Repository", name: "my-repo" })).toBe("repo:my-repo");
  });

  test("Directory: dir:<path>", () => {
    expect(deriveNodeId({ label: "Directory", path: "src/lib" })).toBe("dir:src/lib");
  });

  test("File: file:<path>", () => {
    expect(deriveNodeId({ label: "File", path: "src/app.ts" })).toBe("file:src/app.ts");
  });

  test("Module: mod:<moduleId>", () => {
    expect(deriveNodeId({ label: "Module", moduleId: "src/app", filePath: "src/app.ts" })).toBe(
      "mod:src/app",
    );
  });

  test("Module: falls back to the backing file path when moduleId is unresolved", () => {
    expect(deriveNodeId({ label: "Module", filePath: "src/app.ts" })).toBe("mod:src/app.ts");
  });

  test("Package (internal): pkg:<name>", () => {
    expect(deriveNodeId({ label: "Package", name: "@priyanshu-dev0104/rie-core", external: false })).toBe(
      "pkg:@priyanshu-dev0104/rie-core",
    );
  });

  test("Package (external): pkg:<name>@<version>", () => {
    expect(
      deriveNodeId({ label: "Package", name: "lodash", external: true, version: "4.17.21" }),
    ).toBe("pkg:lodash@4.17.21");
  });

  test("Package (external, missing version) is a programmer error", () => {
    expect(() => deriveNodeId({ label: "Package", name: "lodash", external: true })).toThrow();
  });

  test("Symbol: sym:<moduleId>#<qualifiedName>:<kind>", () => {
    expect(
      deriveNodeId({
        label: "Symbol",
        moduleId: "src/auth",
        qualifiedName: "login",
        kind: "function",
      }),
    ).toBe("sym:src/auth#login:function");
  });

  test("Symbol: a disambiguator distinguishes overloads", () => {
    const first = deriveNodeId({
      label: "Symbol",
      moduleId: "src/auth",
      qualifiedName: "login",
      kind: "function",
      disambiguator: 0,
    });
    const second = deriveNodeId({
      label: "Symbol",
      moduleId: "src/auth",
      qualifiedName: "login",
      kind: "function",
      disambiguator: 1,
    });
    expect(first).toBe("sym:src/auth#login:function:0");
    expect(second).toBe("sym:src/auth#login:function:1");
    expect(first).not.toBe(second);
  });

  test("is pure: the same input always derives the same ID", () => {
    const input = {
      label: "Symbol",
      moduleId: "m",
      qualifiedName: "q",
      kind: "class",
    } as const;
    expect(deriveNodeId(input)).toBe(deriveNodeId(input));
  });
});

describe("edge ID stability", () => {
  test("<TYPE>:<srcId>->:<dstId>", () => {
    const id = deriveEdgeId({
      type: "CALLS",
      src: "sym:auth#login:function",
      dst: "sym:db#query:function",
    });
    expect(id).toBe("CALLS:sym:auth#login:function->:sym:db#query:function");
  });

  test("appends an ordinal when provided", () => {
    const id = deriveEdgeId({
      type: "EXTENDS",
      src: "sym:a#A:class",
      dst: "sym:b#B:class",
      ordinal: 2,
    });
    expect(id).toBe("EXTENDS:sym:a#A:class->:sym:b#B:class:2");
  });

  test("is pure: the same input always derives the same ID", () => {
    const input = { type: "IMPORTS", src: "mod:a", dst: "mod:b" } as const;
    expect(deriveEdgeId(input)).toBe(deriveEdgeId(input));
  });
});
