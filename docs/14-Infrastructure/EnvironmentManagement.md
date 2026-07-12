# Environment Management

How RIE handles environments and environment-specific configuration. For V1–V4 this is light (a local tool); it matters most for V5 (hosted). Config mechanics: `12-Engineering-Standards/ConfigurationManagement.md`.

## Environments by version

| Version | Environments | Notes |
|---|---|---|
| **V1–V3 (CLI)** | just the user's machine + CI | no "staging/prod"; config is per-repo |
| **V4 (extension)** | user's editor; a pre-release channel | Marketplace stable + pre-release versions |
| **V5 (hosted)** | dev, staging, production (per region) | full environment discipline |

## V1–V4: the "environment" is the machine

- RIE reads its behavior from **layered config** (defaults < file < env < flags) — `08-CLI/Configuration.md`. There's no environment matrix to manage; a repo's `rie.config.*` + local overrides is the whole story.
- **Determinism across machines:** POSIX-normalized paths, content hashing, and no machine-state in the graph mean the *same repo + config + version* yields the *same graph* on any environment (developer laptop, CI runner, colleague's machine).
- **Reproducibility:** pin the engine version (in `package.json`/lockfile) so a repo analyzes identically in CI and locally.

## V5: environment discipline (hosted)

Standard multi-environment practice:

```mermaid
flowchart LR
    dev[dev] --> staging[staging] --> prod[production]
    subgraph each["each environment"]
      iac[IaC-provisioned] --- cfg[env config + secrets] --- data[isolated data store]
    end
```

- **Parity:** dev/staging/prod are provisioned from the **same IaC** (`DeploymentStrategy.md`), differing only in scale and config — minimizing "works in staging, breaks in prod."
- **12-factor config:** all environment-specific values come from the environment (env vars + secrets manager), never baked into images. One immutable image runs in every environment.
- **Secrets per environment:** managed secret store, scoped per environment and per tenant (`13-Operations/Security.md`, `15-Platform-Evolution/AuthAndAuthorization.md`).
- **Data isolation:** each environment has its own data stores; production data never flows to lower environments.

## Configuration precedence (unchanged across environments)

The resolution engine is the same everywhere (`12-Engineering-Standards/ConfigurationManagement.md`); only the top override layer differs (CLI flags vs extension settings vs API/tenant config). This means environment behavior is predictable and testable.

## Node/runtime versioning

- **Engine field** pins supported Node (20+ LTS); CI matrix covers active LTS lines.
- Corepack pins the pnpm version for reproducible installs (`12-Engineering-Standards/DevelopmentWorkflow.md`).
- V5 images pin exact runtime versions; upgrades go dev → staging → prod.

## Feature flags (V5)

- Environment/tenant-scoped feature flags gate risky features and enable progressive rollout — evaluated in the stateless API, never in `@priyanshu-dev0104/rie-core` (which stays deterministic and flag-free).

## Reviewer checklist

1. V1–V4 need no environment matrix; config is layered per repo/editor.
2. Same repo+config+version → same graph on any machine (determinism).
3. V5 environments share IaC (parity) and use 12-factor env/secrets.
4. Secrets and data are isolated per environment/tenant.
5. Feature flags live in the service layer, not the deterministic core.
