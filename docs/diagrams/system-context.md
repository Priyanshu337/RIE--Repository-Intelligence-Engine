# C4 Level 1 — System Context (source mirror)

Embedded copy lives in `../03-Architecture/SystemContext.md`.

```mermaid
flowchart TB
    dev([Developer<br/>primary user]):::person
    ci([CI / automation]):::person
    author([Plugin author]):::person
    agent([AI coding agent / LLM<br/>consumer of context]):::person

    rie{{Repository Intelligence Engine<br/>builds & serves the Knowledge Graph}}:::system

    fs[(Source repository<br/>filesystem / git working tree)]:::ext
    reg[(Package registry<br/>npm: plugins + grammars)]:::ext
    llm[(LLM API<br/>optional, AI plugin only)]:::ext
    tool[(Assistant platform config<br/>skills · rules · hooks · MCP)]:::ext

    dev -->|runs CLI commands| rie
    ci -->|automated scans / gates| rie
    rie -->|reads source files| fs
    rie -->|outputs: context, docs, diagrams, insights| dev
    rie -->|context bundle · MCP tools| agent
    rie -->|rie install: writes integration files| tool
    author -->|authors & publishes| reg
    rie -->|resolves & loads| reg
    rie -. only when AI output requested .-> llm

    classDef person fill:#dae8fc,stroke:#6c8ebf,color:#000;
    classDef system fill:#1168bd,stroke:#0b4884,color:#fff;
    classDef ext fill:#f5f5f5,stroke:#999,stroke-dasharray:4 3,color:#000;
```
