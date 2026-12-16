import { z } from 'zod';

export interface ModelRequest<T> {
  name: string;
  /** Who asks, for the cost report. */
  agent: string;
  model: string;
  instructions: string;
  input: string;
  schema: z.ZodType<T>;
  /** The most web searches allowed. Zero turns searching off. */
  searches: number;
  images?: string[];
  /** The request is given up after this long, including repeats. */
  minutes: number;
}

export interface ModelResult<T> {
  value: T;
  /** Addresses that the search tool really visited. */
  consulted: string[];
}

export interface Model {
  ask<T>(request: ModelRequest<T>): Promise<ModelResult<T>>;
}

export interface Usage {
  calls: number;
  searches: number;
  inputTokens: number;
  outputTokens: number;
  dollars: number;
  dollarsByAgent: Record<string, number>;
}

export const emptyUsage = (): Usage => ({
  calls: 0,
  searches: 0,
  inputTokens: 0,
  outputTokens: 0,
  dollars: 0,
  dollarsByAgent: {},
});

/** List prices per million tokens, input and output, on 2026-12-15. */
const PRICES: Record<string, [number, number]> = {
  'gpt-6.3-astra': [8, 40],
  'gpt-6.2-sol': [2, 10],
  'gpt-6.1-terra': [1, 5],
  'gpt-6-luna': [0.1, 0.5],
};
const SEARCH_PRICE = 0.01;
/** An unknown model counts as the most expensive one, so the limit is never too late. */
const priceOf = (model: string) => PRICES[model] ?? PRICES['gpt-6.3-astra']!;

const responseSchema = z.object({
  status: z.string(),
  output: z.array(
    z.looseObject({
      type: z.string(),
      content: z.array(z.looseObject({ type: z.string(), text: z.string().optional() })).optional(),
      action: z
        .looseObject({
          type: z.string().optional(),
          url: z.string().nullish(),
          sources: z.array(z.looseObject({ url: z.string().optional() })).nullish(),
        })
        .nullish(),
    }),
  ),
  usage: z.looseObject({ input_tokens: z.number(), output_tokens: z.number() }).nullish(),
});

export const STOPPED_SEARCH = 'Search stopped';

export const OUT_OF_CREDIT =
  'OpenAI spending limit reached for this API key or account. Raise it at platform.openai.com, then run again to continue';

const RETRYABLE = new Set([408, 409, 429, 500, 502, 503, 504]);

/** A thin client for the Responses API with strict output and a spending cap. */
export function openAiModel(options: {
  apiKey: string;
  maxCalls: number;
  maxDollars: number;
  usage: Usage;
  fetch?: typeof fetch;
  wait?: (ms: number) => Promise<void>;
}): Model {
  const { apiKey, maxCalls, maxDollars, usage } = options;
  const request = options.fetch ?? fetch;
  const wait = options.wait ?? ((ms: number) => new Promise((done) => setTimeout(done, ms)));

  async function send(body: string, minutes: number, searching: boolean): Promise<unknown> {
    const deadline = AbortSignal.timeout(minutes * 60_000);
    for (let attempt = 1; ; attempt += 1) {
      if (usage.calls >= maxCalls) throw new Error(`Request limit reached: ${maxCalls} OpenAI requests`);
      if (usage.dollars >= maxDollars) throw new Error(`Spending limit reached: $${maxDollars}`);
      usage.calls += 1;
      let failure: string;
      try {
        const response = await request('https://api.openai.com/v1/responses', {
          method: 'POST',
          headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
          body,
          signal: deadline,
        });
        if (response.ok) return await response.json();
        const answer = await response.text();
        // Waiting does not help here: the owner has to raise the limit or add credit.
        if (answer.includes('insufficient_quota')) {
          throw new Error(OUT_OF_CREDIT, { cause: 'final' });
        }
        failure = `OpenAI responded ${response.status}: ${answer.slice(0, 300)}`;
        if (!RETRYABLE.has(response.status)) throw new Error(failure, { cause: 'final' });
      } catch (cause) {
        if (cause instanceof Error && cause.cause === 'final') throw cause;
        if (deadline.aborted) {
          throw new Error(`${searching ? STOPPED_SEARCH : 'Request stopped'}: over ${minutes} min`);
        }
        failure = cause instanceof Error ? cause.message : String(cause);
      }
      if (attempt === 3) throw new Error(failure);
      await wait(attempt * 10_000);
    }
  }

  return {
    async ask<T>(task: ModelRequest<T>) {
      const { name, agent, model, instructions, input, schema, searches, images = [], minutes } = task;
      const raw = await send(
        JSON.stringify({
          model,
          instructions,
          input: [
            {
              role: 'user',
              content: [
                { type: 'input_text', text: input },
                ...images.map((url) => ({ type: 'input_image', image_url: url, detail: 'low' })),
              ],
            },
          ],
          text: {
            format: { type: 'json_schema', name, strict: true, schema: z.toJSONSchema(schema) },
          },
          store: false,
          ...(searches > 0
            ? {
                tools: [{ type: 'web_search' }],
                max_tool_calls: searches,
                include: ['web_search_call.action.sources'],
              }
            : {}),
        }),
        minutes,
        searches > 0,
      );
      const response = responseSchema.parse(raw);
      const tokensIn = response.usage?.input_tokens ?? 0;
      const tokensOut = response.usage?.output_tokens ?? 0;
      usage.inputTokens += tokensIn;
      usage.outputTokens += tokensOut;
      const searched = response.output.filter((item) => item.type === 'web_search_call');
      usage.searches += searched.length;
      const [priceIn, priceOut] = priceOf(model);
      const cost =
        (tokensIn * priceIn + tokensOut * priceOut) / 1e6 + searched.length * SEARCH_PRICE;
      usage.dollars += cost;
      usage.dollarsByAgent[agent] = (usage.dollarsByAgent[agent] ?? 0) + cost;
      if (response.status !== 'completed') throw new Error(`The answer “${name}” was not completed`);
      const text = response.output
        .filter((item) => item.type === 'message')
        .flatMap((item) => item.content ?? [])
        .find((part) => part.type === 'output_text')?.text;
      if (!text) throw new Error(`Empty answer “${name}”`);
      return {
        value: schema.parse(JSON.parse(text)),
        consulted: searched
          // Searches list their results; an opened page is named by the action itself.
          .flatMap((item) => [item.action, ...(item.action?.sources ?? [])])
          .flatMap((source) => source?.url ?? []),
      };
    },
  };
}
