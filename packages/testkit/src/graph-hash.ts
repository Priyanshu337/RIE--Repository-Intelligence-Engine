/**
 * Re-exports the canonical graph hash from @ri-engine/rie-contracts under the name
 * used in test assertions, so tests and production (`@ri-engine/rie-core`) always
 * hash a graph the same way.
 */
export { computeGraphHash as graphHash } from "@ri-engine/rie-contracts";
