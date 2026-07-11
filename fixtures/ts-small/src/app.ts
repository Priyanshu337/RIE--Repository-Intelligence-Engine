import { AuthService } from "./auth/service";
import { Logger } from "./util/logger";

export class App {
  private readonly auth: AuthService;

  constructor(private readonly log: Logger) {
    this.auth = new AuthService("seed");
  }

  run(): void {
    this.log.info(String(this.auth.login("root", "secret")));
  }
}
