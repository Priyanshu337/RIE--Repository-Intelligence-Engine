# Authentication & Authorization *(V5)*

Identity and access control for the hosted platform. **Not applicable to V1–V4** (a local tool has nothing to authorize — `00-Overview/NonGoals.md`); designed here for when RIE becomes multi-tenant. Platform context: `HostedPlatform.md`, `14-Infrastructure/HostedPlatformInfra.md`.

## Scope

V5 introduces users, teams, and shared data — so it needs: authentication (who are you), authorization (what may you do), and tenant isolation (whose data). This is standard SaaS security, applied with RIE's determinism/privacy posture (`13-Operations/Security.md`).

## Authentication

| Mechanism | Use |
|---|---|
| **OIDC / SSO** (Google, GitHub, SAML) | human login; enterprise SSO |
| **Personal/CI access tokens** | CLI + CI authenticating to the hosted API |
| **Short-lived service tokens (OAuth2 client-credentials / OIDC)** | service-to-service, agents |
| **Session (secure, httpOnly cookies) or bearer JWT** | web UI |

Principles: standards-based (OIDC/OAuth2), no rolling our own crypto, short-lived tokens with refresh, MFA support via the IdP.

## Authorization (RBAC, tenant-scoped)

```mermaid
flowchart TB
    user[User] --> member[Membership in Tenant/Org]
    member --> role[Role: owner / admin / member / viewer]
    role --> perms[Permissions on resources]
    perms --> proj[Projects / repos]
    perms --> graph[Graph read]
    perms --> settings[Settings / members / billing]
```

- **RBAC** with roles (owner/admin/member/viewer) scoped to a **tenant (org/team)** and optionally per-project.
- **Least privilege** defaults; explicit grants for sensitive actions (manage members, rotate secrets, delete projects).
- Extensible to finer-grained (per-repo, per-branch) policies if needed; start role-based.

## Tenant isolation (the critical property)

- **Every** query, job, output, and cache entry is tenant-scoped; isolation enforced at the **data layer**, not just the app (row-level scoping / separate schemas / per-tenant stores depending on the graph-store choice — `14-Infrastructure/HostedPlatformInfra.md`).
- Worker jobs carry tenant context; server-side plugin execution is **sandboxed** so a plugin can't cross tenants (`ADR-010`, `13-Operations/Security.md`).
- Authorization is checked on **every** API request against the resource's tenant (`APIDesign.md`).

## Secrets & source privacy at scale

- Per-tenant secrets (LLM keys, git tokens) in a managed secret store; never in config/graph/logs (`13-Operations/Security.md`).
- Source code is tenant-private; encryption at rest; graphs (derived from source) inherit the same confidentiality.
- Audit logs for sensitive actions (access, exports, member changes).

## Integration auth (git providers)

- OAuth/app installations to clone/pull repos and receive push webhooks (freshness, `HostedPlatform.md`), with least-privilege scopes and per-tenant credentials.

## Why none of this touches the core

Auth/authz live entirely in the **API/service layer** (`apps/server`). `@priyanshu-dev0104/rie-core` remains a deterministic, identity-free engine — it analyzes a repo given to it and knows nothing of users or tenants. This keeps the core simple, testable, and identical across local/editor/hosted (P3, `EvolutionStrategy.md`).

## Reviewer checklist

1. Standards-based authN (OIDC/OAuth2), short-lived tokens, MFA via IdP.
2. RBAC scoped to tenant/project; least privilege.
3. Tenant isolation enforced at the data layer; every request authorized against resource tenancy.
4. Secrets per-tenant in a secret store; source encrypted; audit logs present.
5. Auth/authz confined to the service layer; `@priyanshu-dev0104/rie-core` stays identity-free.
