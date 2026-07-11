import { Entity } from "./base";
import type { Auditable } from "./base";

export class Account extends Entity implements Auditable {
  constructor(private readonly owner: string) {
    super();
  }

  describe(): string {
    return this.owner;
  }

  audit(): void {
    this.describe();
  }
}
