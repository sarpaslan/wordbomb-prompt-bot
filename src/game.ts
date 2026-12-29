import type { CheckRequest, CheckResult, OpenPrompt, PromptRequest } from "./api.js";
import { blocksRepeats, gameLocales, phaseAt, playable, ROTATION, type Phase } from "./phases.js";
import { apiTurn, judge, normalizeWord, plainSpelling, ruleOf, ruleText, wordPoints, type Rule } from "./rules.js";

const WORD_PATTERN = /^[\p{L}\p{M}'·-]{2,45}$/u;
const USER_GAP_MS = 350;
const RETRY_MS = 30_000;
const FALLBACKS = 3;
const MISS_LIMIT = 5;
const MISS_BLOCK_MS = 2 * 60 * 1000;
const TURN_MISS_LIMIT = 10;
const MAX_EXCLUDE = 200;
const MAX_LOCALES = 20;
const MAX_TURN = 5000;

export const REACTIONS = { ok: "✅", no: "❌", last: "💔", blocked: "🛑" } as const;

export interface Solve {
  name: string;
  word: string;
  points: number;
}

export interface Card {
  phase: Phase;
  text: string;
  thumbnail: string | null;
  image: string | null;
  lastSolve: Solve | null;
  footer: string;
}

export interface Table {
  post(card: Card): Promise<boolean>;
}

export interface Dictionary {
  prompts(request: PromptRequest): Promise<OpenPrompt[]>;
  check(request: CheckRequest): Promise<CheckResult>;
}

export interface Guess {
  userId: string;
  name: string;
  text: string;
  react(emoji: string): void;
}

export interface Score {
  name: string;
  points: number;
}

export interface GameOptions {
  language: string;
  mode: Phase | null;
  notIn: ReadonlyMap<string, string[]>;
  scores: Map<string, Score>;
  retryMs?: number;
  log?: (error: unknown) => void;
  onClosed?: () => void;
}

export class PromptGame {
  private readonly locales: string[];
  private phaseIndex: number;
  private phase: Phase;
  private lastScenarioId: string | undefined;
  private phaseTurn = 0;
  private turn = 0;
  private rule: Rule = { p: "", parts: [] };
  private fixedRule: Rule | null = null;
  private readonly shown: string[] = [];
  private readonly used = new Set<string>();
  private readonly lastAt = new Map<string, number>();
  private readonly misses = new Map<string, number>();
  private readonly blockedUntil = new Map<string, number>();
  private lastSolve: Solve | null = null;
  private turnOpen = false;
  private turnMisses = 0;
  private closed = false;
  private advancing: Promise<void> | null = null;
  private queued = false;
  private readonly wakers = new Set<() => void>();
  private settled: (() => void) | null = null;

  constructor(private readonly table: Table, private readonly dictionary: Dictionary, private readonly options: GameOptions) {
    this.locales = gameLocales(options.language);
    this.phaseIndex = Math.floor(Math.random() * 4);
    this.phase = options.mode ?? phaseAt(this.phaseIndex, options.language, options.notIn);
  }

  start(): Promise<void> {
    const ready = new Promise<void>((resolve) => (this.settled = resolve));
    this.advance();
    return ready;
  }

  stop(): void {
    if (this.closed) return;
    this.closed = true;
    this.turnOpen = false;
    this.settle();
    for (const wake of [...this.wakers]) wake();
    this.options.onClosed?.();
  }

  async guess(guess: Guess): Promise<void> {
    if (this.closed || !this.turnOpen || this.isBlocked(guess.userId)) return;
    const raw = plainSpelling(guess.text).trim().replace(/\s+/g, "-");
    if (!WORD_PATTERN.test(raw)) return;
    const { forms, broke } = judge(raw, this.rule, this.locales);
    if (forms.size === 0) {
      if (broke) this.miss(guess);
      return;
    }
    const key = normalizeWord(raw, this.locales[0]!);

    const now = Date.now();
    if (now - (this.lastAt.get(guess.userId) ?? 0) < USER_GAP_MS) return;
    this.lastAt.set(guess.userId, now);

    if (blocksRepeats(this.phase) && this.used.has(key)) {
      this.miss(guess);
      return;
    }

    const turn = this.turn;
    let result: CheckResult;
    try {
      result = await this.check(raw, forms);
    } catch (error) {
      this.log(error);
      return;
    }
    if (this.closed || this.turn !== turn || !this.turnOpen) return;
    if (!result.ok) {
      this.miss(guess);
      return;
    }
    this.solve(guess, key, forms.get(result.l) ?? normalizeWord(raw, result.l));
  }

  private check(raw: string, forms: Map<string, string>): Promise<CheckResult> {
    if (this.locales.length > 1) return this.dictionary.check({ l: [...forms.keys()].slice(0, MAX_LOCALES), w: raw });
    const request: CheckRequest = { l: this.locales[0]!, w: raw, p: this.rule.p };
    if (this.phase.kind === "chain") request.chain = "random";
    else if (this.phase.scenario) request.scenario = this.phase.scenario;
    return this.dictionary.check(request);
  }

  private solve(guess: Guess, key: string, word: string): void {
    this.turnOpen = false;
    if (blocksRepeats(this.phase)) this.used.add(key);
    guess.react(REACTIONS.ok);
    this.misses.delete(guess.userId);
    const points = wordPoints(word) * (this.phase.payout ?? 1);
    this.lastSolve = { name: guess.name, word, points };
    const score = this.options.scores.get(guess.userId) ?? { name: guess.name, points: 0 };
    score.name = guess.name;
    score.points += points;
    this.options.scores.set(guess.userId, score);
    this.advance(true);
  }

  private miss(guess: Guess): void {
    const count = (this.misses.get(guess.userId) ?? 0) + 1;
    guess.react(count >= MISS_LIMIT ? REACTIONS.blocked : count === MISS_LIMIT - 1 ? REACTIONS.last : REACTIONS.no);
    this.turnMisses++;
    if (this.turnMisses >= TURN_MISS_LIMIT && this.turnOpen) this.skip();
    if (count < MISS_LIMIT) {
      this.misses.set(guess.userId, count);
      return;
    }
    this.misses.delete(guess.userId);
    this.blockedUntil.set(guess.userId, Date.now() + MISS_BLOCK_MS);
  }

  private isBlocked(userId: string): boolean {
    const until = this.blockedUntil.get(userId);
    if (!until) return false;
    if (Date.now() < until) return true;
    this.blockedUntil.delete(userId);
    return false;
  }

  private skip(): void {
    this.turnOpen = false;
    this.fixedRule = null;
    this.lastSolve = null;
    this.advance(true);
  }

  private advance(queue = false): void {
    if (this.closed) return;
    if (this.advancing) {
      if (queue) this.queued = true;
      return;
    }
    this.advancing = this.nextTurn()
      .catch((error) => this.log(error))
      .finally(() => {
        this.advancing = null;
        this.settle();
        if (!this.queued) return;
        this.queued = false;
        this.advance();
      });
  }

  private async nextTurn(): Promise<void> {
    while (!this.closed) {
      if (this.phaseTurn >= this.phase.turns) {
        this.phaseIndex++;
        this.phase = this.options.mode ?? phaseAt(this.phaseIndex, this.options.language, this.options.notIn, this.lastScenarioId);
        this.phaseTurn = 0;
        this.fixedRule = null;
        this.used.clear();
      }

      const rule = await this.nextRule();
      if (this.closed) return;
      if (!rule) {
        this.settle();
        await this.sleep(this.options.retryMs ?? RETRY_MS);
        continue;
      }
      this.rule = rule;
      this.shown.push(rule.p);
      if (this.shown.length > MAX_EXCLUDE) this.shown.shift();
      this.turn++;
      this.phaseTurn++;

      if (!(await this.table.post(this.card()))) {
        this.stop();
        return;
      }
      if (this.closed) return;
      this.turnOpen = true;
      this.turnMisses = 0;
      return;
    }
  }

  private async nextRule(): Promise<Rule | null> {
    if (this.phase.kind === "single" && this.fixedRule) return this.fixedRule;
    const { mode, language, notIn } = this.options;
    const others = ROTATION.filter((phase) => phase !== this.phase && playable(phase, language, notIn));
    const tries = mode ? [this.phase] : [this.phase, ...shuffled(others).slice(0, FALLBACKS)];
    for (const phase of tries) {
      const rule = await this.ruleFor(phase);
      if (!rule) continue;
      if (phase !== this.phase) {
        this.phase = phase;
        this.phaseTurn = 0;
        this.used.clear();
      }
      if (ROTATION.includes(phase)) this.lastScenarioId = phase.id;
      return rule;
    }
    return null;
  }

  private async ruleFor(phase: Phase): Promise<Rule | null> {
    const phaseTurn = this.options.mode && phase.kind === "original" ? this.turn + 1 : phase === this.phase ? this.phaseTurn + 1 : 1;
    const request: PromptRequest = {
      l: this.locales[0]!,
      turn: Math.min(MAX_TURN, Math.max(0, apiTurn(phase, phaseTurn))),
      exclude: this.shown.slice(-MAX_EXCLUDE),
    };
    if (phase.kind === "chain") {
      request.chain = "random";
      if (this.lastSolve) request.after = this.lastSolve.word;
    } else if (phase.scenario) {
      request.scenario = phase.scenario;
    }
    let prompt: OpenPrompt | undefined;
    try {
      [prompt] = await this.dictionary.prompts(request);
    } catch (error) {
      this.log(error);
      return null;
    }
    if (!prompt) return null;
    const rule = ruleOf(prompt);
    if (phase.kind === "single") {
      this.used.clear();
      this.fixedRule = rule;
    }
    return rule;
  }

  private card(): Card {
    const footer = this.options.mode ? `${this.turn}/♾️  ·  /prompt to stop` : `${this.phaseTurn}/${this.phase.turns}`;
    return {
      phase: this.phase,
      text: ruleText(this.rule, this.locales),
      thumbnail: this.rule.banned ? null : this.phase.icon,
      image: this.rule.image ?? null,
      lastSolve: this.lastSolve,
      footer,
    };
  }

  private settle(): void {
    this.settled?.();
    this.settled = null;
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => {
      const timer = setTimeout(() => wake(), ms);
      const wake = () => {
        clearTimeout(timer);
        this.wakers.delete(wake);
        resolve();
      };
      this.wakers.add(wake);
    });
  }

  private log(error: unknown): void {
    (this.options.log ?? console.error)(error);
  }
}

function shuffled<T>(list: T[]): T[] {
  const out = list.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}
