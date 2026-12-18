import { afterEach, describe, expect, it, vi } from "vitest";
import { generate } from "@/assistant/loop";
import type { Respond } from "@/assistant/openai";
import { clip } from "@/assistant/text";

afterEach(() => vi.restoreAllMocks());

const query = {
  userId: "00000000-0000-4000-8000-000000000000",
  model: "fake",
  effort: "low",
  history: [],
  question: "Oi",
  screen: { client: null, front: null },
};

function respond(...replies: unknown[]): Respond {
  let index = 0;
  return async () => replies[index++] as Awaited<ReturnType<Respond>>;
}

describe("clip", () => {
  it("removes NUL, drops lone surrogates and never splits an emoji at the limit", () => {
    expect(clip("a\u0000b", 10)).toBe("ab");
    expect(clip("a😀b", 3)).toBe("a…");
    expect(clip("a😀", 3)).toBe("a😀");
    expect(clip("abcd", 3)).toBe("ab…");
  });
});

it("keeps only output_text, so a refusal is an error in Portuguese instead of an answer", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const result = await generate(query, respond({
    status: "completed",
    output: [{ type: "message", content: [{ type: "refusal", refusal: "Não posso ajudar com isso." }] }],
    usage: { input_tokens: 12, output_tokens: 5 },
  }));
  expect(result.answer).toBeNull();
  expect(result.error).toBe("Não consegui responder agora. Tente de novo.");
  expect(result.inputTokens).toBe(12);
  expect(result.outputTokens).toBe(5);
  expect(JSON.stringify(result)).not.toContain("Não posso ajudar");
});

it("records the tool name clipped and uses the output_text of the final message", async () => {
  const result = await generate(query, respond(
    {
      status: "completed",
      output: [{ type: "function_call", call_id: "call_1", name: "today\u0000", arguments: "{}" }],
      usage: { input_tokens: 1, output_tokens: 2 },
    },
    {
      status: "completed",
      output: [{ type: "message", content: [{ type: "output_text", text: "Hoje é 18/12." }] }],
      usage: { input_tokens: 3, output_tokens: 4 },
    },
  ));
  expect(result.answer).toBe("Hoje é 18/12.");
  expect(result.tools).toEqual([{ name: "today", arguments: "{}" }]);
  expect(result.inputTokens).toBe(4);
  expect(result.outputTokens).toBe(6);
});
