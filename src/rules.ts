import type { OpenPrompt, PromptEdge } from "./api.js";
import type { Phase } from "./phases.js";

export interface Rule {
  p: string;
  parts: string[];
  edge?: PromptEdge;
  length?: number;
  minLength?: number;
  maxLength?: number;
  banned?: string;
  image?: string;
}

export interface Judged {
  forms: Map<string, string>;
  broke: boolean;
}

const KEEPS_ACCENTS = new Set(["sv-SE", "tr-TR", "fi", "ru", "ar", "ro", "pl", "uk", "cs", "ja", "vi"]);
const WHOLE_LETTERS: Record<string, string> = { "ẞ": "SS", "Æ": "AE", "Œ": "OE", "Ø": "O", "Ł": "L" };
const FOREIGN_TO_SWEDISH = /[\u00c0-\u00c3\u00c7-\u00d5\u00d9-\u00e3\u00e7-\u00f5\u00f9-\u024f\u0300-\u036f\u1e00-\u1eff]/g;
const HINDI_LETTER = /^.|(?<!.\u094d)[^\u0901-\u0903\u093c\u093e-\u0943\u0947-\u0949\u094b-\u094d]/gsu;
const REAL_TURNS = 500;
const LENGTH_FREE = 4;
const MAX_POINTS = 45;

export function plainSpelling(text: string): string {
  return text
    .normalize("NFC")
    .replace(/\p{Cf}/gu, "")
    .replace(/[\u2018\u2019\u02BC]/g, "'")
    .replace(/[\u2010-\u2015\u2212]/g, "-");
}

function dictionarySpelling(word: string, locale: string): string {
  switch (locale) {
    case "ru":
      return word.replace(/Ё/g, "Е");
    case "ro":
      return word.replace(/Ş/g, "Ș").replace(/Ţ/g, "Ț");
    case "ar":
      return word
        .replace(/\u0649[\u0654\u0674]/g, "\u064A")
        .replace(/\u0624/g, "\u0648")
        .replace(/\u0626/g, "\u064A")
        .replace(/[\u064B-\u065F\u0670-\u0674\u06E4\u0640]/g, "")
        .replace(/\u06A9/g, "\u0643")
        .replace(/[\u0622\u0623\u0625]/g, "\u0627")
        .replace(/[\uFEF5-\uFEFC]/g, "\u0644\u0627");
    case "sv-SE":
    case "fi":
      return word.replace(FOREIGN_TO_SWEDISH, (letter) => letter.normalize("NFD").replace(/[\u0300-\u036f]/g, ""));
    default:
      return word;
  }
}

export function normalizeWord(word: string, locale: string): string {
  const upper = word.trim().toLocaleUpperCase(locale);
  if (KEEPS_ACCENTS.has(locale)) return dictionarySpelling(upper.normalize("NFC"), locale);
  return upper
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[ẞÆŒØŁ]/g, (letter) => WHOLE_LETTERS[letter]!);
}

export function foldLatin(word: string): string {
  return word
    .replace(/ß|ẞ/g, "SS")
    .replace(/Æ/g, "AE")
    .replace(/Œ/g, "OE")
    .replace(/Ø/g, "O")
    .replace(/Ł/g, "L")
    .replace(/ı/g, "I")
    .normalize("NFD")
    .replace(/\p{M}/gu, "");
}

export function ruleOf(prompt: OpenPrompt): Rule {
  const rule: Rule = { p: prompt.p, parts: prompt.parts ?? [prompt.p] };
  if (prompt.edge) rule.edge = prompt.edge;
  if (prompt.ban) rule.banned = prompt.ban;
  if (prompt.length) rule.length = prompt.length;
  if (prompt.min) rule.minLength = prompt.min;
  if (prompt.max) rule.maxLength = prompt.max;
  if (prompt.image) rule.image = prompt.image;
  return rule;
}

function fitsPrompt(word: string, prompt: string, edge?: PromptEdge): boolean {
  if (edge === "starts") return word.startsWith(prompt);
  if (edge === "ends") return word.endsWith(prompt);
  return word.includes(prompt);
}

function containsParts(target: string, rule: Rule): boolean {
  const [first = "", ...rest] = rule.parts;
  return fitsPrompt(target, first, rule.edge) && rest.every((part) => target.includes(part));
}

function letterCount(word: string, locale: string): number {
  return (locale === "hi" ? word.match(HINDI_LETTER) ?? [] : Array.from(word)).length;
}

function meetsRule(target: string, form: string, rule: Rule, locale: string): boolean {
  if (rule.length && letterCount(form, locale) !== rule.length) return false;
  const characters = Array.from(form).length;
  if (rule.minLength && characters < rule.minLength) return false;
  if (rule.maxLength && characters > rule.maxLength) return false;
  if (rule.banned && Array.from(rule.banned).some((letter) => target.includes(letter))) return false;
  return true;
}

export function judge(raw: string, rule: Rule, locales: string[]): Judged {
  const forms = new Map<string, string>();
  let broke = false;
  for (const locale of locales) {
    const form = normalizeWord(raw, locale);
    const target = locales.length > 1 ? foldLatin(form) : form;
    if (!containsParts(target, rule)) continue;
    if (meetsRule(target, form, rule, locale)) forms.set(locale, form);
    else broke = true;
  }
  return { forms, broke };
}

export function apiTurn(phase: Phase, phaseTurn: number): number {
  if (phase.kind === "original") return Math.round(((phaseTurn - 1) * (REAL_TURNS - 1)) / (phase.turns - 1));
  return phaseTurn - 1;
}

export function wordPoints(word: string): number {
  return Math.min(MAX_POINTS, Math.max(1, Array.from(word).length - LENGTH_FREE));
}

const VARIANTS: Record<string, string> = {
  A: "ÄÅĂÂĄÁ",
  C: "ÇĆČ",
  D: "Ď",
  E: "ĘÉĚ",
  G: "Ğ",
  I: "İÎÍ",
  L: "Ł",
  N: "ŃŇ",
  O: "ÖÓ",
  R: "Ř",
  S: "ŞȘŚŠ",
  T: "ȚŤ",
  U: "ÜÚŮ",
  Y: "Ý",
  Z: "ŹŻŽ",
};

export function letterVariants(prompt: string): string {
  return [...new Set(prompt)]
    .filter((letter) => VARIANTS[letter])
    .map((letter) => `${letter} ${Array.from(VARIANTS[letter]!).join(" ")}`)
    .join("  ·  ");
}

export function promptLabel(prompt: string, edge?: PromptEdge): string {
  if (edge === "starts") return `${prompt}...`;
  if (edge === "ends") return `...${prompt}`;
  return prompt;
}

export function ruleText(rule: Rule, locales: string[]): string {
  const hidden = !!rule.image;
  const label = rule.parts.length > 1 ? rule.parts.join(" + ") : promptLabel(rule.parts[0] ?? rule.p, rule.edge);
  const lines = hidden ? [] : [`# ${label}`];
  if (rule.banned) lines.push(`## ${Array.from(rule.banned).map((letter) => `${letter}\u0338`).join("  ")}`);
  const notes: string[] = [];
  if (rule.length) notes.push(`${rule.length} letters`);
  if (rule.minLength) notes.push(`${rule.minLength}+ letters`);
  if (rule.maxLength) notes.push(`up to ${rule.maxLength} letters`);
  if (notes.length > 0) lines.push(`-# ${notes.join("  ·  ")}`);
  const hint = !hidden && locales.length > 1 ? letterVariants(rule.parts.join("")) : "";
  if (hint) lines.push(`-# ${hint}`);
  return lines.join("\n");
}
