import type { LanguageAnalyzer, LanguageDescriptor } from "@priyanshu-dev0104/rie-contracts";
import { createPythonAnalyzer } from "./analyzer.js";

export const pythonLanguage: LanguageDescriptor = {
  id: "python",
  displayName: "Python",
  extensions: [".py"],
  grammarVersion: "tree-sitter-python@0.23.6",
  createAnalyzer(): LanguageAnalyzer {
    return createPythonAnalyzer();
  },
};
