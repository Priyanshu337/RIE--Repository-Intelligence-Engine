/**
 * Re-exports the canonical graph hash from @rie/contracts under the name
 * used in test assertions, so tests and production (`@rie/core`) always
 * hash a graph the same way.
 */
export { computeGraphHash as graphHash } from "@rie/contracts";
