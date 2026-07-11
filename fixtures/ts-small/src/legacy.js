import merge from "lodash/merge";
import { formatDate } from "./util/format.js";

export function legacyReport(date) {
  return merge({ when: formatDate(date) }, { source: "legacy" });
}
