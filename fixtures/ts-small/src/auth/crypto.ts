import { createHash } from "node:crypto";

export function hashPassword(input: string): string {
  return createHash("sha256").update(input).digest("hex");
}

export const ROUNDS = 10;
