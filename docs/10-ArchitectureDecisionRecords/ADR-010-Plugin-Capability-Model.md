# ADR-010: Plugin Capability & Permission Model

- **Status:** Accepted
- **Date:** 2026-07
- **Related:** ADR-002 (Plugin Architecture), `07-Plugins/PluginArchitecture.md`, `13-Operations/Security.md`
- **Principles upheld:** P6 (plugin-first), P9 (safe by construction), P3 (determinism boundary)

## Context

Plugins are third-party code running inside RIE. They need graph access to be useful, but unrestricted access (write the graph, read arbitrary files, phone home) is unsafe and would let a plugin break determinism or exfiltrate code. We need a model that is safe, transparent, and ergonomic.

## Decision

**Plugins declare the capabilities they need; the host grants them explicitly, defaulting to least privilege.** Graph access is **read-only**. Network is **denied by default**. Capabilities are visible to users (`rie plugins list`) and enforced at runtime.

```ts
type Capability = "readGraph" | "writeOutput" | "readFiles" | "network" | "env";
```

| Capability | Grants | Default |
|---|---|---|
| `readGraph` | Query the graph via `GraphQuery` (read-only) | granted |
| `writeOutput` | Write within the run's scoped output directory | granted (path-scoped) |
| `readFiles` | Read source files beyond graph data | off; granted via config/prompt |
| `network` | Outbound network (e.g. LLM API) | **off**; explicit opt-in |
| `env` | Read specific named env vars (e.g. API key) | off; explicit, scoped |

## Rationale

- **Least privilege (P9).** A plugin gets only what it declares and the user grants. A docs plugin never needs `network`; an LLM plugin does and must say so.
- **Read-only graph (P1/P6).** Only the core writes the graph; plugins consume. Enforced by types *and* a read-only proxy — no write path is reachable.
- **Determinism boundary (P3).** `network` is the marker of non-determinism; requiring it to be declared makes "is this output deterministic?" answerable up front.
- **Transparency.** Users see each plugin's capabilities before running it — informed consent.

## Enforcement

- **Manifest check:** capabilities are read from the plugin before activation; the host compares to granted set.
- **Read-only graph:** the host hands plugins a `GraphQuery` (no mutation methods); the underlying `GraphStore` write API is not exposed.
- **Scoped filesystem:** `writeOutput` is confined to the run's output dir; path traversal is rejected. `readFiles` is scoped to the repo root.
- **Network gate:** without `network`, the plugin's runtime has no outbound access granted; attempts are blocked and diagnosed.
- **Failure isolation:** a plugin exceeding or crashing is caught → `RIE3xxx` diagnostic → other plugins continue.

## Alternatives considered

| Alternative | Pros | Cons | Verdict |
|---|---|---|---|
| **Full trust (no model)** | Simplest | Unsafe; any plugin can exfiltrate/break determinism | Rejected |
| **OS sandbox / separate process per plugin (V1)** | Strong isolation | Heavy, complex IPC, premature for V1 | Deferred (path below) |
| **WASM-sandboxed plugins (V1)** | Strong isolation, portable | Limits plugin ecosystem (must compile to WASM), tooling immature for rich plugins | Deferred |
| **Capability model, in-process (chosen)** | Safe enough, transparent, ergonomic, ships now | Not a hard security boundary against malicious native code | **Accepted** for V1 |

## Consequences

**Positive**
- Safe defaults; transparent permissions; determinism boundary explicit.
- Good DX — declaring a few capabilities is trivial.

**Negative / costs**
- In-process capability gating is **not** a hard sandbox against determined malicious code (mitigated: users install plugins deliberately; provenance guidance; sandbox path defined below).
- Some plugins need `readFiles`/`network`; UX for granting must be clear (config + one-time prompt).

## Evolution

```mermaid
flowchart LR
    v1["V1: in-process<br/>capability gating"] --> v4["V4/V5: worker-thread / WASM<br/>isolation for untrusted plugins"]
    v4 --> mkt["Signed plugins + registry trust<br/>(hosted marketplace)"]
```

- **V1:** capability model, in-process, read-only graph, network-off-by-default.
- **V4/V5:** stronger isolation (worker/WASM) especially for third-party plugins in the hosted platform; signed plugins and registry-level trust (`15-Platform-Evolution/`).

## Revisit triggers

Reopen if RIE begins auto-installing/running untrusted plugins (raising the threat model), or if the hosted platform runs third-party plugins server-side (mandating real sandboxing before that ships).
