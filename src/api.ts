const API_URL = "https://dictionary.wordbomb.io/v1";
const TIMEOUT_MS = 10_000;

export type PromptEdge = "starts" | "ends";

export interface OpenPrompt {
  p: string;
  c: number;
  parts?: string[];
  edge?: PromptEdge;
  ban?: string;
  length?: number;
  min?: number;
  max?: number;
  image?: string;
}

export interface PromptRequest {
  l: string;
  scenario?: string;
  chain?: string;
  after?: string;
  turn?: number;
  exclude?: string[];
}

export interface CheckRequest {
  l: string | string[];
  w: string;
  p?: string;
  scenario?: string;
  chain?: string;
}

export type CheckResult = { ok: true; l: string } | { ok: false; reason: string };

export interface ScenarioInfo {
  id: number;
  name: string;
  notIn?: string[];
}

export class DictionaryApiError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
    this.name = "DictionaryApiError";
  }
}

export class DictionaryApi {
  constructor(private readonly key: string, private readonly url = API_URL) {}

  async prompts(request: PromptRequest): Promise<OpenPrompt[]> {
    const { prompts } = await this.call<{ prompts: OpenPrompt[] }>("POST", "/prompts", request);
    return prompts;
  }

  check(request: CheckRequest): Promise<CheckResult> {
    return this.call<CheckResult>("POST", "/check", request);
  }

  async scenarios(): Promise<ScenarioInfo[]> {
    const { scenarios } = await this.call<{ scenarios: ScenarioInfo[] }>("GET", "/scenarios");
    return scenarios;
  }

  private async call<T>(method: "GET" | "POST", path: string, body?: unknown): Promise<T> {
    const response = await fetch(`${this.url}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${this.key}`,
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) {
      const error = await response.json().then((data: { error?: string }) => data.error, () => undefined);
      throw new DictionaryApiError(response.status, `${path}: ${error ?? `HTTP ${response.status}`}`);
    }
    return (await response.json()) as T;
  }
}
