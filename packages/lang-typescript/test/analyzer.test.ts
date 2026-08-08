import type { FileFacts, SymbolFact } from "@ri-engine/rie-contracts";
import { describe, expect, test } from "vitest";
import { javascriptLanguage, typescriptLanguage } from "../src/index.js";

function extract(source: string, path = "src/mod.ts"): FileFacts {
  return typescriptLanguage.createAnalyzer().extractFacts(source, path);
}

function symbol(facts: FileFacts, qualifiedName: string, kind?: string): SymbolFact | undefined {
  return facts.symbols.find(
    (s) => s.qualifiedName === qualifiedName && (kind === undefined || s.kind === kind),
  );
}

describe("typescript analyzer", () => {
  test("extracts exported and internal functions with spans and signatures", () => {
    const facts = extract(
      [
        "export function login(user: string): boolean {",
        "  return user !== '';",
        "}",
        "function helper() {}",
      ].join("\n"),
    );

    const login = symbol(facts, "login", "function");
    expect(login).toBeDefined();
    expect(login?.exported).toBe(true);
    expect(login?.visibility).toBe("public");
    expect(login?.span.startLine).toBe(1);
    expect(login?.signature).toContain("login(user: string): boolean");

    const helper = symbol(facts, "helper", "function");
    expect(helper?.exported).toBe(false);
    expect(helper?.visibility).toBe("internal");
  });

  test("extracts leading doc comments (JSDoc + line blocks) onto symbols (F1)", () => {
    const facts = extract(
      [
        "/** Escalate the conversation to a human agent. */",
        "export function handoff(): void {}",
        "",
        "// gather the user's lead details",
        "// before ending the session",
        "const captureLead = () => {};",
        "",
        "export class Widget {",
        "  /** render the widget to the DOM */",
        "  render(): void {}",
        "}",
        "",
        "function noDoc() {}",
      ].join("\n"),
    );

    expect(symbol(facts, "handoff", "function")?.docComment).toBe(
      "Escalate the conversation to a human agent.",
    );
    expect(symbol(facts, "captureLead")?.docComment).toBe(
      "gather the user's lead details before ending the session",
    );
    expect(symbol(facts, "Widget.render", "method")?.docComment).toBe("render the widget to the DOM");
    expect(symbol(facts, "noDoc", "function")?.docComment).toBeUndefined();
  });

  test("a comment separated by a blank line is not attached as a doc (F1)", () => {
    const facts = extract(
      ["// unrelated banner", "", "", "export function far(): void {}"].join("\n"),
    );
    expect(symbol(facts, "far", "function")?.docComment).toBeUndefined();
  });

  test("extracts class members with kinds, visibility and memberOf", () => {
    const facts = extract(
      [
        "export class Auth {",
        "  private secret = 'x';",
        "  constructor(key: string) {}",
        "  private validate(u: string): boolean { return true; }",
        "  get token(): string { return this.secret; }",
        "  set token(v: string) { this.secret = v; }",
        "  static create(): Auth { return new Auth('k'); }",
        "}",
      ].join("\n"),
    );

    expect(symbol(facts, "Auth", "class")?.exported).toBe(true);
    expect(symbol(facts, "Auth.secret", "field")?.visibility).toBe("private");
    expect(symbol(facts, "Auth.constructor", "constructor")).toBeDefined();
    const validate = symbol(facts, "Auth.validate", "method");
    expect(validate?.visibility).toBe("private");
    expect(validate?.memberOf).toBe("Auth");
    // members are reachable through their parent — they are never module exports
    expect(validate?.exported).toBe(false);
    expect(symbol(facts, "Auth.secret", "field")?.exported).toBe(false);
    expect(symbol(facts, "Auth.token", "getter")).toBeDefined();
    expect(symbol(facts, "Auth.token", "setter")).toBeDefined();
    expect(symbol(facts, "Auth.create", "method")).toBeDefined();
  });

  test("extracts interface, type alias, enum and enum members", () => {
    const facts = extract(
      [
        "export interface User { id: string; rename?(): void }",
        "export type UserId = string;",
        "export enum Role { Admin, Member = 'm' }",
      ].join("\n"),
    );

    expect(symbol(facts, "User", "interface")?.exported).toBe(true);
    expect(symbol(facts, "User.id", "property")?.memberOf).toBe("User");
    expect(symbol(facts, "User.id", "property")?.exported).toBe(false);
    expect(symbol(facts, "User.rename", "method")).toBeDefined();
    expect(symbol(facts, "UserId", "typeAlias")).toBeDefined();
    expect(symbol(facts, "Role", "enum")).toBeDefined();
    expect(symbol(facts, "Role.Admin", "enumMember")?.exported).toBe(false);
    expect(symbol(facts, "Role.Member", "enumMember")).toBeDefined();
  });

  test("const declarations are constants, let are variables, all declarators captured", () => {
    const facts = extract(
      ["export const VERSION = '1', extra = 2;", "let counter = 0;"].join("\n"),
    );

    expect(symbol(facts, "VERSION", "constant")?.exported).toBe(true);
    expect(symbol(facts, "extra", "constant")).toBeDefined();
    const counter = symbol(facts, "counter", "variable");
    expect(counter?.exported).toBe(false);
  });

  test("captures every import kind", () => {
    const facts = extract(
      [
        "import Def from './a';",
        "import { b, c as d } from './b';",
        "import * as ns from './c';",
        "import './side';",
        "import type { T } from './t';",
        "async function lazy() { await import('./dyn'); }",
      ].join("\n"),
    );

    const byKind = Object.fromEntries(facts.imports.map((i) => [i.importKind, i.specifier]));
    expect(byKind).toEqual({
      default: "./a",
      named: "./b",
      namespace: "./c",
      sideEffect: "./side",
      typeOnly: "./t",
      dynamic: "./dyn",
    });
  });

  test("records re-exports and marks locally exported names", () => {
    const facts = extract(
      [
        "export { App } from './app';",
        "export * from './all';",
        "const local = 1;",
        "export { local };",
      ].join("\n"),
    );

    expect(facts.reExports).toHaveLength(2);
    expect(facts.reExports[0]).toMatchObject({ specifier: "./app", names: ["App"] });
    expect(facts.reExports[1]?.specifier).toBe("./all");
    expect(facts.reExports[1]?.names).toBeUndefined();
    expect(symbol(facts, "local", "constant")?.exported).toBe(true);
  });

  test("overloads get deterministic disambiguators in declaration order", () => {
    const facts = extract(
      [
        "export function pad(n: number): string;",
        "export function pad(s: string): string;",
        "export function pad(v: unknown): string { return String(v); }",
      ].join("\n"),
    );

    const pads = facts.symbols.filter((s) => s.qualifiedName === "pad" && s.kind === "function");
    expect(pads).toHaveLength(3);
    expect(pads.map((p) => p.disambiguator)).toEqual([undefined, 1, 2]);
  });

  test("syntax errors degrade to a partial parse with a diagnostic, never a throw", () => {
    const facts = extract(["export function ok() {}", "export function broken( {"].join("\n"));

    expect(facts.parseStatus).toBe("partial");
    expect(facts.diagnostics.some((d) => d.code === "RIE1301" && d.severity === "warning")).toBe(
      true,
    );
    expect(symbol(facts, "ok", "function")).toBeDefined();
  });

  test("reports path, language and line count", () => {
    const facts = extract("export const x = 1;\nexport const y = 2;\n", "src/consts.ts");
    expect(facts.path).toBe("src/consts.ts");
    expect(facts.languageId).toBe("typescript");
    expect(facts.parseStatus).toBe("ok");
    expect(facts.loc).toBe(2);
  });

  test("parses .tsx via the tsx grammar", () => {
    const facts = extract(
      "export function Button() { return <button>go</button>; }",
      "src/Button.tsx",
    );
    expect(facts.parseStatus).toBe("ok");
    expect(symbol(facts, "Button", "function")?.exported).toBe(true);
  });
});

describe("semantic facts (M2)", () => {
  test("import statements carry name bindings", () => {
    const facts = extract(
      [
        "import Def from './a';",
        "import { b, c as d } from './b';",
        "import * as ns from './c';",
        "import './side';",
      ].join("\n"),
    );

    const bySpecifier = Object.fromEntries(facts.imports.map((i) => [i.specifier, i.bindings]));
    expect(bySpecifier["./a"]).toEqual([{ local: "Def", imported: "default" }]);
    expect(bySpecifier["./b"]).toEqual([
      { local: "b", imported: "b" },
      { local: "d", imported: "c" },
    ]);
    expect(bySpecifier["./c"]).toEqual([{ local: "ns", imported: "*" }]);
    expect(bySpecifier["./side"] ?? []).toEqual([]);
  });

  test("call sites are attributed to their innermost enclosing symbol", () => {
    const facts = extract(
      [
        "import { hashPassword } from './crypto';",
        "export class Auth {",
        "  login(pw: string): boolean {",
        "    return this.validate(hashPassword(pw));",
        "  }",
        "  private validate(t: string): boolean { return t.length > 0; }",
        "}",
        "boot();",
      ].join("\n"),
    );

    const byCallee = new Map(facts.calls.map((c) => [c.callee, c]));
    expect(byCallee.get("hashPassword")?.caller).toBe("Auth.login");
    expect(byCallee.get("hashPassword")?.kind).toBe("call");
    expect(byCallee.get("this.validate")?.caller).toBe("Auth.login");
    // module-level call: no enclosing symbol
    expect(byCallee.get("boot")?.caller).toBeUndefined();
  });

  test("new expressions are call facts of kind new", () => {
    const facts = extract(
      [
        "import { Logger } from './logger';",
        "export function make(): Logger { return new Logger(); }",
      ].join("\n"),
    );

    const news = facts.calls.filter((c) => c.kind === "new");
    expect(news).toHaveLength(1);
    expect(news[0]).toMatchObject({ callee: "Logger", caller: "make" });
  });

  test("chained-receiver calls are skipped (receiver type is unknowable without inference)", () => {
    const facts = extract(
      [
        "import { createHash } from 'node:crypto';",
        "export function h(s: string): string {",
        "  return createHash('sha256').update(s).digest('hex');",
        "}",
      ].join("\n"),
    );

    expect(facts.calls.map((c) => c.callee)).toEqual(["createHash"]);
  });

  test("extends/implements clauses become heritage facts for classes and interfaces", () => {
    const facts = extract(
      [
        "import { Entity, Auditable, Trackable } from './base';",
        "export class Account extends Entity implements Auditable, Trackable {}",
        "export interface Big extends Auditable, Trackable {}",
      ].join("\n"),
    );

    expect(facts.heritage).toEqual([
      expect.objectContaining({ symbol: "Account", clause: "extends", target: "Entity" }),
      expect.objectContaining({ symbol: "Account", clause: "implements", target: "Auditable" }),
      expect.objectContaining({ symbol: "Account", clause: "implements", target: "Trackable" }),
      expect.objectContaining({ symbol: "Big", clause: "extends", target: "Auditable" }),
      expect.objectContaining({ symbol: "Big", clause: "extends", target: "Trackable" }),
    ]);
  });

  test("non-call uses of imported names become references (value + type positions), deduped per context", () => {
    const facts = extract(
      [
        "import { User } from './user';",
        "import { defaultLogger } from './logger';",
        "export function greet(u: User): User {",
        "  const copy: User = u;",
        "  const log = defaultLogger;",
        "  return copy;",
        "}",
      ].join("\n"),
    );

    const refs = facts.references.map((r) => `${r.context}:${r.name}`).sort();
    // User used three times in greet → one deduped reference
    expect(refs).toEqual(["greet:User", "greet:defaultLogger"]);
  });

  test("references exclude import statements, call callees, and heritage targets", () => {
    const facts = extract(
      [
        "import { Entity, helper } from './base';",
        "export class Sub extends Entity {",
        "  go(): void { helper(); }",
        "}",
      ].join("\n"),
    );

    expect(facts.references).toEqual([]);
    expect(facts.calls.some((c) => c.callee === "helper")).toBe(true);
    expect(facts.heritage.some((h) => h.target === "Entity")).toBe(true);
  });
});

describe("javascript analyzer", () => {
  test("extracts functions, classes and imports from .js", () => {
    const facts = javascriptLanguage
      .createAnalyzer()
      .extractFacts(
        [
          "import { readFile } from './fs.js';",
          "export function go() {}",
          "class Runner { run() {} }",
        ].join("\n"),
        "src/go.js",
      );

    expect(facts.languageId).toBe("javascript");
    expect(facts.parseStatus).toBe("ok");
    expect(symbol(facts, "go", "function")?.exported).toBe(true);
    expect(symbol(facts, "Runner", "class")).toBeDefined();
    expect(symbol(facts, "Runner.run", "method")?.memberOf).toBe("Runner");
    expect(facts.imports[0]).toMatchObject({ specifier: "./fs.js", importKind: "named" });
  });
});
