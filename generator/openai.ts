import { z } from 'zod';

export interface ModelRequest<T> {
  name: string;
  instructions: string;
  input: string;
  schema: z.ZodType<T>;
  /** The most web searches allowed. Zero turns searching off. */
  searches: number;
  images?: string[];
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
}

const responseSchema = z.object({
  status: z.string(),
  output: z.array(
    z.looseObject({
      type: z.string(),
      content: z.array(z.looseObject({ type: z.string(), text: z.string().optional() })).optional(),
      action: z
        .looseObject({
          type: z.string().optional(),
          sources: z.array(z.looseObject({ url: z.string().optional() })).nullish(),
        })
        .nullish(),
    }),
  ),
  usage: z.looseObject({ input_tokens: z.number(), output_tokens: z.number() }).nullish(),
});

const RETRYABLE = new Set([408, 409, 429, 500, 502, 503, 504]);

/** A thin client for the Responses API with strict output and a spending cap. */
export function openAiModel(options: {
  apiKey: string;
  model: string;
  maxCalls: number;
  usage: Usage;
  fetch?: typeof fetch;
  wait?: (ms: number) => Promise<void>;
}): Model {
  const { apiKey, model, maxCalls, usage } = options;
  const request = options.fetch ?? fetch;
  const wait = options.wait ?? ((ms: number) => new Promise((done) => setTimeout(done, ms)));

  async function send(body: string): Promise<unknown> {
    for (let attempt = 1; ; attempt += 1) {
      if (usage.calls >= maxCalls) throw new Error(`Досягнуто межі: ${maxCalls} запитів до OpenAI`);
      usage.calls += 1;
      let failure: string;
      try {
        const response = await request('https://api.openai.com/v1/responses', {
          method: 'POST',
          headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
          body,
          signal: AbortSignal.timeout(15 * 60_000),
        });
        if (response.ok) return await response.json();
        failure = `OpenAI відповів ${response.status}: ${(await response.text()).slice(0, 300)}`;
        if (!RETRYABLE.has(response.status)) throw new Error(failure, { cause: 'final' });
      } catch (cause) {
        if (cause instanceof Error && cause.cause === 'final') throw cause;
        failure = cause instanceof Error ? cause.message : String(cause);
      }
      if (attempt === 3) throw new Error(failure);
      await wait(attempt * 10_000);
    }
  }

  return {
    async ask<T>({ name, instructions, input, schema, searches, images = [] }: ModelRequest<T>) {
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
      );
      const response = responseSchema.parse(raw);
      usage.inputTokens += response.usage?.input_tokens ?? 0;
      usage.outputTokens += response.usage?.output_tokens ?? 0;
      const searched = response.output.filter((item) => item.type === 'web_search_call');
      usage.searches += searched.length;
      if (response.status !== 'completed') throw new Error(`Відповідь «${name}» не завершено`);
      const text = response.output
        .filter((item) => item.type === 'message')
        .flatMap((item) => item.content ?? [])
        .find((part) => part.type === 'output_text')?.text;
      if (!text) throw new Error(`Порожня відповідь «${name}»`);
      return {
        value: schema.parse(JSON.parse(text)),
        consulted: searched
          .flatMap((item) => item.action?.sources ?? [])
          .flatMap((source) => source.url ?? []),
      };
    },
  };
}
