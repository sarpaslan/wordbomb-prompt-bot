export type PhaseKind = "original" | "chain" | "single" | "scenario";

export interface Phase {
  id: string;
  name: string;
  kind: PhaseKind;
  turns: number;
  icon: string;
  color: number;
  scenario?: string;
  payout?: number;
}

export const MULTI = "multi";

export const LANGUAGES: Record<string, string> = {
  "en-US": "English",
  "pt-BR": "Portuguese (BR)",
  "it-IT": "Italian",
  "tr-TR": "Turkish",
  "fr-FR": "French",
  "es-ES": "Spanish",
  "tl-TL": "Tagalog",
  "de-DE": "German",
  "sv-SE": "Swedish",
  "id-ID": "Indonesian",
  "mc-MC": "Minecraft",
  "ca-CA": "Catalan",
  ar: "Arabic",
  ru: "Russian",
  fi: "Finnish",
  nl: "Dutch",
  ro: "Romanian",
  pl: "Polish",
  "el-GR": "Greek",
  uk: "Ukrainian",
  cs: "Czech",
  hi: "Hindi",
  cy: "Welsh",
  ja: "Japanese",
};

export const MULTI_LOCALES = ["en-US", "pt-BR", "it-IT", "tr-TR", "fr-FR", "es-ES", "tl-TL", "de-DE", "sv-SE", "id-ID", "ca-CA", "fi", "nl", "ro", "pl", "cs", "cy"];

export function gameLocales(language: string): string[] {
  return language === MULTI ? MULTI_LOCALES : [language];
}

const WCDN = "https://wcdn.wordbomb.io/";
const SCENARIO_COLOR = 0x9b6ad6;

function banner(name: string): string {
  return `${WCDN}scenarios/banner/${name}.webp?v=4`;
}

function scenario(id: string, name: string, fields: Partial<Phase> = {}): Phase {
  return { id, name, kind: "scenario", scenario: id, turns: 20, icon: banner(id), color: SCENARIO_COLOR, ...fields };
}

export const ORIGINAL: Phase = { id: "original", name: "Original", kind: "original", turns: 50, icon: `${WCDN}gamemodes/0.jpg`, color: 0xe0533d };

export const CHAIN: Phase = { id: "chain", name: "Chain", kind: "chain", turns: 50, icon: `${WCDN}gamemodes/1.jpg`, color: 0x3fa7d6 };

export const PLATES: Phase = scenario("plates", "License Plates", { scenario: "plate-scenario", icon: banner("plate-scenario"), color: 0xd6a23f });

const SINGLE_PROMPTS: Phase[] = [
  scenario("single-prompt-preset", "Single Prompt At most 4000", { kind: "single" }),
  scenario("single-prompt-500", "Single Prompt At most 500", { kind: "single" }),
  scenario("single-prompt-128", "Single Prompt At most 128", { kind: "single" }),
  scenario("single-prompt-starts", "Single Prompt Starts With", { kind: "single" }),
  scenario("single-prompt-ends", "Single Prompt Ends With", { kind: "single" }),
];

const SCENARIOS: Phase[] = [
  scenario("sub-500-preset", "At most 500"),
  scenario("sub-50-preset", "At most 50"),
  scenario("sub-8-preset", "At most 8"),
  scenario("sub-1-preset", "At most 1"),
  scenario("four-letter", "4 Letter Syllables"),
  scenario("four-letter-max-50", "4 Letter At most 50"),
  scenario("four-letter-max-8", "4 Letter At most 8"),
  scenario("four-letter-max-1", "4 Letter At most 1"),
  scenario("min-1-preset", "Min 1"),
  scenario("hypo-prompts", "Hypo Prompts"),
  scenario("chaos-scenario", "Chaos"),
  scenario("long-word-preset", "Size Matters"),
  scenario("multi-word", "Multi Word"),
  scenario("size-limit", "Size Limit", { turns: 10 }),
  scenario("lipogram", "Lipogram", { turns: 10, payout: 2 }),
  scenario("double-prompt", "Double Prompt", { payout: 2 }),
  scenario("all-syllables-preset", "All Syllables"),
];

export const ROTATION: Phase[] = [...SINGLE_PROMPTS, PLATES, ...SCENARIOS];

export const ALL_PHASES: Phase[] = [ORIGINAL, CHAIN, ...ROTATION];

export function phaseById(id: string): Phase | undefined {
  return ALL_PHASES.find((phase) => phase.id === id);
}

export function playable(phase: Phase, language: string, notIn: ReadonlyMap<string, string[]>): boolean {
  return language === MULTI || !phase.scenario || !(notIn.get(phase.scenario) ?? []).includes(language);
}

export function phaseAt(index: number, language: string, notIn: ReadonlyMap<string, string[]>, lastScenarioId?: string): Phase {
  const slot = index % 4;
  if (slot === 0) return ORIGINAL;
  if (slot === 2) return CHAIN;
  const pool = ROTATION.filter((phase) => phase.id !== lastScenarioId && playable(phase, language, notIn));
  return pool[Math.floor(Math.random() * pool.length)] ?? ORIGINAL;
}

export function blocksRepeats(phase: Phase): boolean {
  return phase.kind === "single" || phase.kind === "chain";
}
