export abstract class Entity {
  abstract describe(): string;
}

export interface Auditable {
  audit(): void;
}
