# Knowledge Graph — Schema (source mirror)

Embedded copies live in `../05-KnowledgeGraph/GraphOverview.md` and `GraphSchema.md`.

## Property-graph shape (logical)

```mermaid
erDiagram
    REPOSITORY ||--o{ DIRECTORY : CONTAINS
    DIRECTORY ||--o{ DIRECTORY : CONTAINS
    DIRECTORY ||--o{ FILE : CONTAINS
    FILE ||--o| MODULE : CONTAINS
    REPOSITORY ||--o{ PACKAGE : declares
    MODULE ||--o{ SYMBOL : DECLARES
    MODULE ||--o{ SYMBOL : EXPORTS
    MODULE ||--o{ MODULE : IMPORTS
    MODULE ||--o{ PACKAGE : IMPORTS
    PACKAGE ||--o{ PACKAGE : DEPENDS_ON
    SYMBOL ||--o{ SYMBOL : CALLS
    SYMBOL ||--o{ SYMBOL : REFERENCES
    SYMBOL ||--o{ SYMBOL : EXTENDS
    SYMBOL ||--o{ SYMBOL : IMPLEMENTS
    SYMBOL ||--o{ SYMBOL : MEMBER_OF

    FILE {
      string id PK
      string path
      string kind
      string language
      string contentHash
    }
    SYMBOL {
      string id PK
      string name
      string qualifiedName
      string kind
      string visibility
      bool exported
    }
    PACKAGE {
      string id PK
      string name
      string version
      bool external
    }
```

## SQLite realization (physical)

```mermaid
erDiagram
    NODES ||--o{ EDGES : "src / dst"
    NODES {
      TEXT id PK
      TEXT label
      TEXT kind
      TEXT name
      TEXT qname
      TEXT file_id
      TEXT props "JSON"
    }
    EDGES {
      TEXT id PK
      TEXT type
      TEXT src
      TEXT dst
      INTEGER ordinal
      TEXT file_id
      TEXT props "JSON"
    }
    META {
      TEXT key PK
      TEXT value
    }
```
