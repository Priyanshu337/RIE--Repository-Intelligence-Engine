import { hashPassword } from "./crypto";
import type { User } from "@models/user";

export const AUTH_VERSION = "1.0";

export class AuthService {
  constructor(private readonly seed: string) {}

  login(name: string, password: string): boolean {
    const user: User = { id: name, name };
    return this.validate(hashPassword(password + this.seed)) && user.id !== "";
  }

  private validate(token: string): boolean {
    return token.length > 8;
  }
}
