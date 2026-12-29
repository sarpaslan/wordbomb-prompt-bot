import assert from "node:assert/strict";
import { test } from "node:test";
import type { CheckRequest, CheckResult, OpenPrompt, PromptRequest } from "../src/api.js";
import { PromptGame, REACTIONS, type Card, type GameOptions, type Score } from "../src/game.js";
import { CHAIN, MULTI, ORIGINAL, phaseById, type Phase } from "../src/phases.js";

class FakeChannel {
  readonly cards: Card[] = [];

  constructor(private readonly works = true) {}

  async post(card: Card): Promise<boolean> {
    if (this.works) this.cards.push(card);
    return this.works;
  }
}

class FakeApi {
  readonly asked: PromptRequest[] = [];
  readonly checked: CheckRequest[] = [];

  constructor(private readonly queue: OpenPrompt[], private readonly verdict: (request: CheckRequest) => CheckResult) {}

  async prompts(request: PromptRequest): Promise<OpenPrompt[]> {
    this.asked.push(request);
    const next = this.queue.shift();
    return next ? [next] : [];
  }

  async check(request: CheckRequest): Promise<CheckResult> {
    this.checked.push(request);
    return this.verdict(request);
  }
}

const ACCEPT = (request: CheckRequest): CheckResult => ({ ok: true, l: Array.isArray(request.l) ? request.l[0]! : request.l });

function setup(mode: Phase, queue: OpenPrompt[], verdict = ACCEPT, options: Partial<GameOptions> = {}, channel = new FakeChannel()) {
  const api = new FakeApi(queue, verdict);
  const scores = new Map<string, Score>();
  const game = new PromptGame(channel, api, { language: "en-US", mode, notIn: new Map(), scores, retryMs: 10, log: () => {}, ...options });
  return { channel, api, scores, game };
}

function guess(name: string, text: string, reactions: string[] = []) {
  return { userId: name, name, text, react: (emoji: string) => void reactions.push(emoji) };
}

async function until(done: () => boolean): Promise<void> {
  for (let i = 0; i < 200 && !done(); i++) await new Promise((resolve) => setTimeout(resolve, 5));
  assert.ok(done(), "timed out");
}

test("a chain solve scores the letters past four, and the next chain prompt follows the solved word", async () => {
  const { channel, api, scores, game } = setup(CHAIN, [{ p: "AN", c: 10 }, { p: "NA", c: 8 }]);
  game.start();
  await until(() => channel.cards.length === 1);
  const reactions: string[] = [];
  await game.guess(guess("ada", "bananas", reactions));
  await until(() => channel.cards.length === 2);
  assert.deepEqual(reactions, [REACTIONS.ok]);
  assert.deepEqual(api.checked[0], { l: "en-US", w: "bananas", p: "AN", chain: "random" });
  assert.equal(api.asked[1]?.chain, "random");
  assert.equal(api.asked[1]?.after, "BANANAS");
  assert.deepEqual(api.asked[1]?.exclude, ["AN"]);
  assert.deepEqual(channel.cards[1]?.lastSolve, { name: "ada", word: "BANANAS", points: 3 });
  assert.equal(channel.cards[1]?.text, "# NA");
  assert.equal(scores.get("ada")?.points, 3);
  game.stop();
});

test("a word played earlier in a chain is a miss and never reaches the API", async () => {
  const { channel, api, game } = setup(CHAIN, [{ p: "AN", c: 10 }, { p: "NA", c: 8 }]);
  game.start();
  await until(() => channel.cards.length === 1);
  await game.guess(guess("ada", "banana"));
  await until(() => channel.cards.length === 2);
  const reactions: string[] = [];
  await game.guess(guess("bo", "banana", reactions));
  assert.deepEqual(reactions, [REACTIONS.no]);
  assert.equal(api.checked.length, 1);
  await game.guess(guess("cy", "nachos"));
  assert.equal(api.checked.length, 2);
  game.stop();
});

test("a word that breaks the prompt's rules is a miss without asking the API, and lipogram pays double", async () => {
  const { channel, api, scores, game } = setup(phaseById("lipogram")!, [{ p: "AN!E", parts: ["AN"], ban: "E", c: 10 }, { p: "OR!E", parts: ["OR"], ban: "E", c: 10 }]);
  game.start();
  await until(() => channel.cards.length === 1);
  assert.equal(channel.cards[0]?.text, "# AN\n## E̸");
  assert.equal(channel.cards[0]?.thumbnail, null);
  const broke: string[] = [];
  const unrelated: string[] = [];
  await game.guess(guess("ada", "planet", broke));
  await game.guess(guess("bo", "hello", unrelated));
  assert.deepEqual(broke, [REACTIONS.no]);
  assert.deepEqual(unrelated, []);
  assert.equal(api.checked.length, 0);
  await game.guess(guess("cy", "banana"));
  assert.deepEqual(api.checked[0], { l: "en-US", w: "banana", p: "AN!E", scenario: "lipogram" });
  assert.equal(scores.get("cy")?.points, 4);
  game.stop();
});

test("four misses warn, the fifth blocks the player, and ten misses on one prompt skip it", async () => {
  const { channel, api, game } = setup(phaseById("lipogram")!, [{ p: "AN!E", parts: ["AN"], ban: "E", c: 10 }, { p: "OR!E", parts: ["OR"], ban: "E", c: 10 }]);
  game.start();
  await until(() => channel.cards.length === 1);
  const reactions: string[] = [];
  for (const word of ["planet", "anemone", "banner", "manner", "lantern"]) await game.guess(guess("ada", word, reactions));
  assert.deepEqual(reactions, [REACTIONS.no, REACTIONS.no, REACTIONS.no, REACTIONS.last, REACTIONS.blocked]);
  await game.guess(guess("ada", "banana", reactions));
  assert.equal(reactions.length, 5);
  assert.equal(api.checked.length, 0);
  for (const name of ["bo", "cy", "di", "ed"]) await game.guess(guess(name, "planet"));
  assert.equal(channel.cards.length, 1);
  await game.guess(guess("fay", "planet"));
  await until(() => channel.cards.length === 2);
  assert.equal(channel.cards[1]?.text, "# OR\n## E̸");
  assert.equal(channel.cards[1]?.lastSolve, null);
  game.stop();
});

test("a single prompt mode keeps its prompt every turn and refuses repeats", async () => {
  const { channel, api, game } = setup(phaseById("single-prompt-500")!, [{ p: "AN", c: 400 }, { p: "XQ", c: 3 }]);
  game.start();
  await until(() => channel.cards.length === 1);
  await game.guess(guess("ada", "banana"));
  await until(() => channel.cards.length === 2);
  assert.equal(channel.cards[1]?.text, "# AN");
  assert.equal(api.asked.length, 1);
  await game.guess(guess("bo", "banana"));
  assert.equal(api.checked.length, 1);
  await game.guess(guess("cy", "bandana"));
  await until(() => channel.cards.length === 3);
  assert.deepEqual(api.checked[1], { l: "en-US", w: "bandana", p: "AN", scenario: "single-prompt-500" });
  game.stop();
});

test("a multi language game folds accents, shows the letter variants and asks every language the word fits", async () => {
  const { channel, api, game } = setup(ORIGINAL, [{ p: "ET", c: 900 }], ACCEPT, { language: MULTI });
  game.start();
  await until(() => channel.cards.length === 1);
  assert.equal(api.asked[0]?.l, "en-US");
  assert.equal(channel.cards[0]?.text, "# ET\n-# E Ę É Ě  ·  T Ț Ť");
  await game.guess(guess("ada", "été"));
  const request = api.checked[0]!;
  assert.equal(request.p, undefined);
  assert.ok(Array.isArray(request.l) && request.l.includes("fr-FR") && request.l.includes("tr-TR"));
  await until(() => api.asked.length >= 2);
  game.stop();
});

test("a word typed with a phone keyboard's curly apostrophe or dash is checked with the plain one", async () => {
  const { channel, api, game } = setup(ORIGINAL, [{ p: "AN", c: 900 }, { p: "KN", c: 900 }, { p: "AN", c: 900 }]);
  await game.start();
  await game.guess(guess("ada", "can\u2019t"));
  await until(() => channel.cards.length === 2);
  await game.guess(guess("bo", "well\u2010known"));
  await until(() => channel.cards.length === 3);
  assert.deepEqual(api.checked.map((request) => request.w), ["can't", "well-known"]);
  assert.equal(channel.cards[1]?.lastSolve?.word, "CAN'T");
  game.stop();
});

test("a word in a spelling the dictionary folds still finds its prompt and is solved", async () => {
  const typed: [string, string, string, string][] = [
    ["ru", "ЕЛ", "ёлка", "ЕЛКА"],
    ["ar", "\u0627\u0643", "\u0623\u0643\u0644", "\u0627\u0643\u0644"],
    ["ro", "ȚĂ", "via\u0163\u0103", "VIAȚĂ"],
    ["sv-SE", "DE", "idé", "IDE"],
    ["fi", "ÅNG", "ångström", "ÅNGSTRÖM"],
    ["fi", "FE", "café", "CAFE"],
    ["fr-FR", "COE", "cœur", "COEUR"],
  ];
  for (const [language, p, text, word] of typed) {
    const { channel, api, game } = setup(ORIGINAL, [{ p, c: 900 }, { p, c: 900 }], ACCEPT, { language });
    await game.start();
    await game.guess(guess("ada", text));
    assert.equal(api.checked.length, 1, `${language} ${text}`);
    await until(() => channel.cards.length === 2);
    assert.equal(channel.cards[1]?.lastSolve?.word, word);
    game.stop();
  }
});

test("a Catalan word with a middle dot is checked and solved", async () => {
  const { channel, api, game } = setup(ORIGINAL, [{ p: "LEG", c: 900 }, { p: "L·L", c: 900 }], ACCEPT, { language: "ca-CA" });
  await game.start();
  await game.guess(guess("ada", "col·legi"));
  await until(() => channel.cards.length === 2);
  assert.deepEqual(api.checked[0], { l: "ca-CA", w: "col·legi", p: "LEG" });
  assert.equal(channel.cards[1]?.lastSolve?.word, "COL·LEGI");
  game.stop();
});

test("a channel the bot can't post in stops the game", async () => {
  let closed = 0;
  const { game } = setup(ORIGINAL, [{ p: "AN", c: 900 }], ACCEPT, { onClosed: () => closed++ }, new FakeChannel(false));
  game.start();
  await until(() => closed === 1);
  await game.guess(guess("ada", "banana"));
  assert.equal(closed, 1);
});

test("a Hindi game keeps vowel signs, so a word with the prompt's syllable is checked and solved", async () => {
  const { channel, api, game } = setup(ORIGINAL, [{ p: "कि", c: 900 }, { p: "जन", c: 900 }], ACCEPT, { language: "hi" });
  await game.start();
  assert.equal(channel.cards.length, 1);
  const reactions: string[] = [];
  await game.guess(guess("ada", "किताब", reactions));
  await until(() => channel.cards.length === 2);
  assert.deepEqual(reactions, [REACTIONS.ok]);
  assert.deepEqual(api.checked[0], { l: "hi", w: "किताब", p: "कि" });
  assert.equal(channel.cards[1]?.lastSolve?.word, "किताब");
  game.stop();
});

test("an exact length in Hindi counts vowel signs and joined consonants with their letter, a minimum counts every character", async () => {
  const played: [string, OpenPrompt, string][] = [
    ["size-limit", { p: "ओगी=6", parts: ["ओगी"], length: 6, c: 2 }, "उकटवाओगी"],
    ["size-limit", { p: "ओगी=6", parts: ["ओगी"], length: 6, c: 2 }, "अघाओगी"],
    ["long-word-preset", { p: "ओगी", min: 8, c: 900 }, "उकटवाओगी"],
    ["long-word-preset", { p: "ओगी", min: 8, c: 900 }, "अघाओगी"],
  ];
  const reactions: string[] = [];
  const checked: string[] = [];
  for (const [mode, prompt, word] of played) {
    const { api, game } = setup(phaseById(mode)!, [prompt], ACCEPT, { language: "hi" });
    await game.start();
    await game.guess(guess("ada", word, reactions));
    game.stop();
    checked.push(...api.checked.map((request) => request.w));
  }
  assert.deepEqual(reactions, [REACTIONS.ok, REACTIONS.no, REACTIONS.ok, REACTIONS.no]);
  assert.deepEqual(checked, ["उकटवाओगी", "उकटवाओगी"]);
});
