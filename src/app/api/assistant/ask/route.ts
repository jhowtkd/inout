import { eq } from "drizzle-orm";
import { z } from "zod";
import { getAuthConfig } from "@/auth/config";
import { requireAuth, UnauthenticatedError } from "@/auth/session";
import { assistantQuota, reserve, type AssistantQuota } from "@/assistant/history";
import { generate } from "@/assistant/loop";
import { modelSettings, responsesClient } from "@/assistant/openai";
import { getDb } from "@/db/client";
import { assistantMessages } from "@/db/schema";

const request = z.strictObject({
  id: z.uuid().nullable(),
  question: z.string().max(2000).trim().min(1).refine(s => !s.includes("\0")),
  screen: z.strictObject({ client: z.string().max(200).nullable(), front: z.uuid().nullable() }),
});

export type AskResult =
  | { error: string; id?: never; quota?: AssistantQuota }
  | { id: string; answer: string | null; error: string | null; quota?: AssistantQuota };

function json(body: AskResult, status = 200) {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

// Unlike a Server Action, a route has no default body limit. Even fully escaped, the input fits in 16 KiB.
async function readInput(req: Request) {
  let size = 0;
  const body = req.body?.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      size += chunk.byteLength;
      if (size > 16_384) controller.error(new Error("Pergunta grande demais."));
      else controller.enqueue(chunk);
    },
  }));
  return request.safeParse(await new Response(body).json().catch(() => null));
}

export async function POST(req: Request) {
  let reserved: string | null = null;
  let quota: AssistantQuota | null = null;
  try {
    const { user } = await requireAuth();
    const config = getAuthConfig();
    if (!config || req.headers.get("origin") !== new URL(config.appUrl).origin) {
      return json({ error: "Origem inválida." }, 403);
    }
    const key = process.env.OPENAI_API_KEY?.trim();
    if (!key) return json({ error: "Assistente não configurado" }, 503);
    const parsed = await readInput(req);
    if (!parsed.success) return json({ error: "Confira a pergunta (até 2.000 caracteres) e os filtros." }, 400);
    const { id, question, screen } = parsed.data;
    const { model, effort } = modelSettings();
    const turn = await reserve(user.id, id, question, model);
    if (turn.error) {
      quota = await assistantQuota(user.id);
      return json({ error: turn.error, quota }, quota.remaining === 0 ? 429 : 409);
    }
    reserved = turn.id;
    quota = await assistantQuota(user.id);
    const result = await generate({
      userId: user.id, history: turn.history, question, model, effort, screen,
    }, responsesClient(key));
    await getDb().db.update(assistantMessages).set(result).where(eq(assistantMessages.id, turn.messageId));
    return json({ id: turn.id, answer: result.answer, error: result.error, quota });
  } catch (error) {
    if (error instanceof UnauthenticatedError) return json({ error: error.message }, 401);
    console.error("assistant: question failed");
    if (!reserved) return json({ error: "Não consegui abrir a conversa. Tente de novo." }, 500);
    return json({
      id: reserved, answer: null, error: "Não consegui responder agora. Tente de novo.", ...(quota ? { quota } : {}),
    }, 500);
  }
}
