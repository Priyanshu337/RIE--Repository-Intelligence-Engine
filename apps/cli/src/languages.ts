/**
 * The composition root's language set (ModuleBoundaries.md): languages are
 * additive packages injected here — the core never changes when one lands.
 */
import type { LanguageDescriptor } from "@ri-engine/rie-contracts";
import { pythonLanguage } from "@ri-engine/rie-lang-python";
import { defaultLanguages } from "@ri-engine/rie-lang-typescript";

export const ALL_LANGUAGES: LanguageDescriptor[] = [...defaultLanguages, pythonLanguage];
