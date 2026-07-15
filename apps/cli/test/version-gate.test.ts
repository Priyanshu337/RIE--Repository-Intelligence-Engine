import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import { assertSupportedNode, ENGINE_VERSION } from "../src/index.js";

describe("node version gate", () => {
  it("rejects old Node with a message naming both versions and the fix", () => {
    const msg = assertSupportedNode("22.11.0");
    expect(msg).toMatch(/requires Node >=22\.13/);
    expect(msg).toMatch(/22\.11\.0/);
    expect(msg).toMatch(/rie doctor/);
  });

  it("rejects Node 20", () => {
    expect(assertSupportedNode("20.19.0")).not.toBeNull();
  });

  it("accepts 22.13+, 24+, and the running Node", () => {
    expect(assertSupportedNode("22.13.0")).toBeNull();
    expect(assertSupportedNode("24.0.0")).toBeNull();
    expect(assertSupportedNode(process.versions.node)).toBeNull();
  });
});

describe("--version", () => {
  it("matches package.json and is never 0.0.0", () => {
    const pkg = createRequire(import.meta.url)("../package.json") as { version: string };
    expect(ENGINE_VERSION).toBe(pkg.version);
    expect(ENGINE_VERSION).not.toBe("0.0.0");
  });
});
