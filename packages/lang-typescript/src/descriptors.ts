/**
 * TypeScript/JavaScript language descriptors (docs/06-Pipeline/LanguageDetection.md).
 * Grammar: tree-sitter behind the LanguageAnalyzer contract (ADR-006) —
 * the core never sees tree-sitter.
 */
import type { LanguageAnalyzer, LanguageDescriptor } from "@priyanshu-dev0104/rie-contracts";
import { createTsAnalyzer } from "./analyzer.js";

export const typescriptLanguage: LanguageDescriptor = {
  id: "typescript",
  displayName: "TypeScript",
  extensions: [".ts", ".tsx", ".mts", ".cts"],
  grammarVersion: "tree-sitter-typescript@0.23.2",
  createAnalyzer(): LanguageAnalyzer {
    return createTsAnalyzer("typescript");
  },
};

export const javascriptLanguage: LanguageDescriptor = {
  id: "javascript",
  displayName: "JavaScript",
  extensions: [".js", ".jsx", ".mjs", ".cjs"],
  grammarVersion: "tree-sitter-javascript@0.23.1",
  createAnalyzer(): LanguageAnalyzer {
    return createTsAnalyzer("javascript");
  },
};

/** The composition-root default set (apps/cli). */
export const defaultLanguages: LanguageDescriptor[] = [typescriptLanguage, javascriptLanguage];
