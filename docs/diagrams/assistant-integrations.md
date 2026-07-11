# Assistant integrations — install flow (source mirror)

Embedded copy lives in `../08-CLI/AssistantIntegrations.md`.

```mermaid
flowchart TB
    cmd["rie install --platform &lt;id&gt;"] --> desc["resolve Platform Descriptors<br/>(registry, integration-templates/v1)"]
    desc --> scope["resolve Install Scope<br/>(project default in a repo)"]
    scope --> render["render templates<br/>(offline, deterministic)"]
    render --> plan["compute write plan<br/>create · marker patch · namespaced merge"]
    plan --> consent{"--dry-run / confirm?"}
    consent -->|dry-run| print[/print diff, write nothing/]
    consent -->|confirmed| write["apply writes (idempotent)"]
    write --> verify["run verify probes"]
    verify --> report[/summary + RIE4xxx diagnostics if any/]
```
