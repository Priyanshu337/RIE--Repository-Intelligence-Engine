import { App } from "./index";
import { Logger } from "./util/logger";

export function boot(): App {
  const app = new App(new Logger());
  app.run();
  return app;
}
