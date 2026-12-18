"use server";

import { eq } from "drizzle-orm";
import { z } from "zod";
import { requireAuth, UnauthenticatedError } from "@/auth/session";
import { reserve, startChat } from "@/assistant/history";
import { generate } from "@/assistant/loop";
import { assistantEnabled, modelSettings, responsesClient } from "@/assistant/openai";
import { getDb } from "@/db/client";
import { assistantMessages } from "@/db/schema";

const request = z.strictObject({
  id: z.uuid().nullable(),
  question: z.string().max(2000).trim().min(1).refine(s => !s.includes("\0")),
  screen: z.strictObject({ client: z.string().max(200).nullable(), front: z.uuid().nullable() }),
});

function failure(error: unknown) {
  if (error instanceof UnauthenticatedError) return { error: error.message };
  console.error("assistant: action failed");
  return { error: "Não consegui abrir a conversa. Tente de novo." };
}

type Refusal = { error: string; id?: never };

export async function newChatAction(): Promise<Refusal | { id: string }> {
  try {
    const { user } = await requireAuth();
    if (!assistantEnabled()) return { error: "Assistente não configurado" };
    return { id: await startChat(user.id) };
  } catch (error) {
    return failure(error);
  }
}

export async function askAction(input: z.infer<typeof request>): Promise<
  Refusal | { id: string; answer: string | null; error: string | null }
> {
  let reserved: string | null = null;
  try {
    const { user } = await requireAuth();
    const key = process.env.OPENAI_API_KEY?.trim();
    if (!key) return { error: "Assistente não configurado" };
    const parsed = request.safeParse(input);
    if (!parsed.success) return { error: "Confira a pergunta (até 2.000 caracteres) e os filtros." };
    const { id, question, screen } = parsed.data;
    const { model, effort } = modelSettings();
    const turn = await reserve(user.id, id, question, model);
    if (turn.error) return { error: turn.error };
    reserved = turn.id;
    const result = await generate({
      userId: user.id, history: turn.history, question, model, effort, screen,
    }, responsesClient(key));
    await getDb().db.update(assistantMessages).set(result).where(eq(assistantMessages.id, turn.messageId));
    return { id: turn.id, answer: result.answer, error: result.error };
  } catch (error) {
    if (error instanceof UnauthenticatedError) return { error: error.message };
    if (!reserved) return failure(error);
    console.error("assistant: action failed");
    return { id: reserved, answer: null, error: "Não consegui responder agora. Tente de novo." };
  }
}
