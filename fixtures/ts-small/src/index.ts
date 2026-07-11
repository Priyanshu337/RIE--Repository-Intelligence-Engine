export { App } from "./app";
export * from "./models/user";
import { defaultLogger } from "./util/logger";

defaultLogger.info("boot");
