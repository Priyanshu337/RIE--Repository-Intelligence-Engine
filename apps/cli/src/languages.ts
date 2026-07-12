/**
 * The composition root's language set (ModuleBoundaries.md): languages are
 * additive packages injected here — the core never changes when one lands.
 */
import type { LanguageDescriptor } from "@priyanshu-dev0104/rie-contracts";
import { pythonLanguage } from "@priyanshu-dev0104/rie-lang-python";
import { defaultLanguages } from "@priyanshu-dev0104/rie-lang-typescript";

export const ALL_LANGUAGES: LanguageDescriptor[] = [...defaultLanguages, pythonLanguage];
