/**
 * The composition root's language set (ModuleBoundaries.md): languages are
 * additive packages injected here — the core never changes when one lands.
 */
import type { LanguageDescriptor } from "@rie/contracts";
import { pythonLanguage } from "@rie/lang-python";
import { defaultLanguages } from "@rie/lang-typescript";

export const ALL_LANGUAGES: LanguageDescriptor[] = [...defaultLanguages, pythonLanguage];
