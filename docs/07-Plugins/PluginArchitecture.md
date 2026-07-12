# Plugin Architecture

Plugins are RIE's **backends** (compiler analogy): they consume a read-only view of the Knowledge Graph and produce Outputs. Even first-party outputs (AI context, docs, diagrams, dependency graph) are plugins — we use the same contract we expose (Principle P6). Design decision & rationale: `10-ADR/ADR-002-PluginArchitecture.md`; capability model: `ADR-010`; output contracts: `ADR-011`.

## Goals

1. **Extensible from day one** — third parties add value without forking the core.
2. **Safe** — plugins get read-only graph access and only the capabilities they declare (`ADR-010`, `13-Operations/Security.md`).
3. **Stable** — a versioned API plugins compile against (`12-Engineering-Standards/VersioningStrategy.md`).
4. **Ergonomic** — a minimal plugin is < 50 lines, fully typed (DX goal).
5. **Deterministic-friendly** — deterministic plugins are first-class; non-deterministic ones (LLM-backed) are explicitly labeled.

> **Not plugins:** assistant integration templates (`rie install`, `ADR-013`) are deliberately *not* plugins — they run outside the scan lifecycle and write into the user's repo/tool config, a surface the capability model forbids (`ADR-010`). They live as declarative data at the composition root: `08-CLI/AssistantIntegrations.md`.

## The plugin contract

A plugin is a module exporting a definition (hook-based, inspired by Rollup/Vite/ESLint):

```ts
interface RiePlugin {
  name: string;                       // "ai-context"
  apiVersion: string;                 // engine API semver range it targets
  capabilities: Capability[];         // declared up front (see ADR-010)
  outputs?: OutputDescriptor[];       // what it can produce + output schema ids

  // lifecycle hooks (all optional; called in this order)
  setup?(ctx: SetupContext): void | Promise<void>;
  analyze?(graph: GraphQuery, ctx: RunContext): void | Promise<void>;   // read graph, compute
  generate?(graph: GraphQuery, ctx: RunContext): Output | Promise<Output>; // produce artifact
  teardown?(ctx: RunContext): void | Promise<void>;
}

type Capability = "readGraph" | "writeOutput" | "network" | "readFiles" | "env";
```

### Hook lifecycle

```mermaid
sequenceDiagram
    autonumber
    participant Host as Plugin host
    participant Cap as Capability gate
    participant Plugin
    participant Q as GraphQuery (read-only)
    Host->>Plugin: read manifest (name, apiVersion, capabilities)
    Host->>Cap: verify apiVersion compat + grant capabilities
    Cap-->>Host: ok / denied
    Host->>Plugin: setup(ctx)
    Host->>Plugin: analyze(Q, ctx)
    Plugin->>Q: query graph (bounded)
    Host->>Plugin: generate(Q, ctx) → Output
    Host->>Plugin: teardown(ctx)
    Host-->>Host: validate Output against schema
```

## Read-only graph access

Plugins receive a `GraphQuery` (`05-KnowledgeGraph/QueryModel.md`) — a read-only surface. There is **no write path** to the graph from a plugin: the host wraps the store in a read-only proxy and the `GraphStore.applyDelta` method is not on `GraphQuery`. This enforces "plugins consume, core produces" (P1/P6) both by types and at runtime.

## Capability model (summary)

Plugins **declare** capabilities; the host **grants** them (with user control). A plugin that didn't declare `network` cannot make network calls; one without `writeOutput` cannot write files. Full model, defaults, and enforcement: `ADR-010` and `13-Operations/Security.md`.

| Capability | Grants | Default |
|---|---|---|
| `readGraph` | Query the graph | granted (core purpose) |
| `writeOutput` | Write into the run's output directory | granted (scoped path) |
| `readFiles` | Read source files (beyond the graph) | prompt/config |
| `network` | Make network requests (e.g. LLM API) | **denied unless opted in** |
| `env` | Read specific env vars | scoped, explicit |

## Output contract

Every Output conforms to a **versioned Output Schema** (`ADR-011`): a typed, self-describing artifact (bundle/markdown/mermaid/json) with a `schemaId` and `schemaVersion`. This lets consumers (CI, other tools, the hosted API) rely on output shape.

```ts
interface Output {
  pluginName: string;
  schemaId: string;         // e.g. "ai-context/v1"
  schemaVersion: string;
  deterministic: boolean;   // false for LLM-backed outputs
  artifacts: OutputArtifact[]; // files or in-memory payloads
  meta?: Record<string, unknown>;
}
```

## Discovery, loading & isolation

- **Discovery:** plugins are resolved from config (`plugins: [...]`), local paths, or npm packages (`rie-plugin-*` / `@scope/rie-plugin-*` convention).
- **Loading:** dynamic `import()`; the manifest (name, apiVersion, capabilities) is read before activation.
- **Isolation (V1):** plugins run in-process but capability-gated (no graph writes, scoped FS, network off by default). Failure isolation: a throwing plugin is caught, recorded as a Diagnostic, and never breaks the run or other plugins (`03-Architecture/SequenceDiagrams.md` §6).
- **Isolation (future):** worker-thread or WASM sandboxing for stronger guarantees on untrusted plugins (`13-Operations/Security.md`).

## API versioning & compatibility

- The engine exposes `apiVersion` (semver). Plugins declare a compatible range.
- The host refuses to load a plugin whose range excludes the current engine (clear Diagnostic), preventing silent breakage.
- Deprecations follow a documented window (`12-Engineering-Standards/VersioningStrategy.md`).

## Determinism policy

- A plugin that only reads the graph and computes is **deterministic** and marks its output so.
- A plugin using `network`/LLMs is **non-deterministic**; it must set `deterministic:false`. The core never becomes non-deterministic because of a plugin — plugins are backends, downstream of the deterministic graph (P2/P3).

## Writing a minimal plugin (illustrative)

```ts
import type { RiePlugin } from "@priyanshu-dev0104/rie-contracts";

const plugin: RiePlugin = {
  name: "orphan-files",
  apiVersion: "^1.0.0",
  capabilities: ["readGraph", "writeOutput"],
  outputs: [{ schemaId: "report/v1" }],
  async generate(graph) {
    const orphans: string[] = [];
    for await (const f of graph.findNodes({ label: "File", kind: "source" })) {
      const importers = graph.importers(f.id);
      if ((await importers.next()).done) orphans.push(f.props.path as string);
    }
    return {
      pluginName: "orphan-files", schemaId: "report/v1", schemaVersion: "1.0.0",
      deterministic: true,
      artifacts: [{ path: "orphans.json", content: JSON.stringify(orphans, null, 2) }],
    };
  },
};
export default plugin;
```

## Reviewer checklist

1. Plugins get read-only graph access — no write path exists.
2. Capabilities are declared and enforced; `network` is off by default.
3. Outputs validate against a versioned schema.
4. A plugin failure never breaks the run or other plugins.
5. First-party outputs use the same contract as third-party plugins.

**First-party plugins:** `AIContextPlugin.md`, `DocumentationPlugin.md`, `DiagramPlugin.md`, `FuturePlugins.md`.
