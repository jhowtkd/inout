import { z } from "zod";

const endpoint = "https://api.openai.com/v1/responses";

export function assistantEnabled() {
  return !!process.env.OPENAI_API_KEY?.trim();
}

const usage = z.object({ input_tokens: z.int().nonnegative(), output_tokens: z.int().nonnegative() });
const completed = z.object({
  status: z.literal("completed"),
  output: z.array(z.discriminatedUnion("type", [
    z.looseObject({ type: z.literal("reasoning") }),
    z.looseObject({
      type: z.literal("function_call"), name: z.string().max(64), arguments: z.string(), call_id: z.string(),
    }),
    z.looseObject({
      type: z.literal("message"),
      content: z.array(z.union([
        z.looseObject({ type: z.literal("output_text"), text: z.string() }),
        z.looseObject({ type: z.literal("refusal"), refusal: z.string() }),
      ])),
    }),
  ])),
  usage,
});
const responseSchema = z.discriminatedUnion("status", [
  completed,
  z.object({ status: z.literal("incomplete"), usage }),
]);

export type Respond = (body: object, signal: AbortSignal) => Promise<z.infer<typeof responseSchema>>;

// The only caller-supplied transport in tests is a fake. Never propagate an
// upstream body, request headers, or the exceptions of the HTTP implementation.
export function responsesClient(key: string, send = fetch, url = endpoint): Respond {
  return async (body, signal) => {
    try {
      if (url !== endpoint) throw new Error();
      const response = await send(url, {
        method: "POST", redirect: "error", cache: "no-store", signal,
        headers: { Authorization: "Bearer " + key, "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!response.ok) {
        await response.body?.cancel();
        throw new Error();
      }
      const result = responseSchema.parse(await response.json());
      if (JSON.stringify(result).includes(key)) throw new Error();
      return result;
    } catch {
      throw new Error("Falha na consulta ao assistente.");
    }
  };
}

export function modelSettings() {
  return {
    model: process.env.OPENAI_MODEL?.trim() || "gpt-6-luna",
    effort: process.env.OPENAI_REASONING_EFFORT?.trim() || "medium",
  };
}
