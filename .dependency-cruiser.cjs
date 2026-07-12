/**
 * Enforces the module boundary rules in docs/03-Architecture/ModuleBoundaries.md.
 * @type {import('dependency-cruiser').IConfiguration}
 */
module.exports = {
  forbidden: [
    {
      name: "no-circular",
      severity: "error",
      comment: "Dependency cycles are forbidden (ModuleBoundaries.md).",
      from: {},
      to: { circular: true },
    },
    // Only a package's index.ts is a public surface — no deep imports into
    // another package's internals (ProjectStructure.md). Written per-package
    // (rather than a single generic pattern) so intra-package relative
    // imports between sibling files are never mistaken for a cross-package
    // violation: `from.pathNot` excludes the package's own src from "outside".
    ...[
      "contracts",
      "testkit",
      "core",
      "graph-store-sqlite",
      "lang-typescript",
      "lang-python",
      "plugin-host",
      "plugin-ai-context",
      "plugin-report",
    ].map((pkg) => ({
      name: `no-deep-imports-${pkg}`,
      severity: "error",
      comment: `Only packages/${pkg}/src/index.ts is a public surface for other packages.`,
      from: { pathNot: `^packages/${pkg}/src` },
      to: { path: `^packages/${pkg}/src/(?!index\\.ts$)` },
    })),
    // Concrete adapters implement contracts and nothing else in the workspace;
    // they are composed with core at the edge (apps/cli) — ModuleBoundaries.md.
    ...[
      "graph-store-sqlite",
      "lang-typescript",
      "lang-python",
      "plugin-host",
      "plugin-ai-context",
      "plugin-report",
    ].map((pkg) => ({
      name: `${pkg}-depends-only-on-contracts`,
      severity: "error",
      comment: `@rie/${pkg}'s only workspace dependency is @priyanshu-dev0104/rie-contracts (ModuleBoundaries.md).`,
      from: { path: `^packages/${pkg}/src` },
      to: { path: `^packages/(?!contracts|${pkg})[^/]+/(src|dist)` },
    })),
    {
      name: "no-deep-imports-cli",
      severity: "error",
      comment: "Only apps/cli/src/index.ts is a public surface for other packages.",
      from: { pathNot: "^apps/cli/src" },
      to: { path: "^apps/cli/src/(?!index\\.ts$)" },
    },
    {
      name: "core-depends-only-on-contracts",
      severity: "error",
      comment:
        "@priyanshu-dev0104/rie-core's production deps must be exactly {@priyanshu-dev0104/rie-contracts, stdlib}. Concrete stores/languages/plugins are composed at the edge (apps/cli).",
      from: { path: "^packages/core/src" },
      to: {
        // cross-package imports resolve through each package's `exports`
        // map to its built `dist/`, not its `src/` — match both so this
        // catches real `@rie/*` imports, not just relative-path ones.
        path: "^packages/(?!contracts|core)[^/]+/(src|dist)",
      },
    },
    {
      name: "contracts-has-no-internal-deps",
      severity: "error",
      comment: "@priyanshu-dev0104/rie-contracts is the stable center — it depends on nothing else in the workspace.",
      from: { path: "^packages/contracts/src" },
      to: { path: "^(packages|apps)/(?!contracts)" },
    },
  ],
  options: {
    doNotFollow: { path: "node_modules" },
    tsPreCompilationDeps: true,
    tsConfig: { fileName: "tsconfig.json" },
    enhancedResolveOptions: {
      exportsFields: ["exports"],
      conditionNames: ["import", "node", "types"],
    },
  },
};
