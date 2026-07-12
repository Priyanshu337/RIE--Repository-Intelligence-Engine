/**
 * Re-exports the canonical graph hash from @priyanshu-dev0104/rie-contracts under the name
 * used in test assertions, so tests and production (`@priyanshu-dev0104/rie-core`) always
 * hash a graph the same way.
 */
export { computeGraphHash as graphHash } from "@priyanshu-dev0104/rie-contracts";
