"use server";

import { requireAuth, UnauthenticatedError } from "@/auth/session";
import { assistantQuota, startChat } from "@/assistant/history";
import { assistantEnabled } from "@/assistant/openai";

export async function newChatAction(): Promise<{ error: string; id?: never } | { id: string }> {
  try {
    const { user } = await requireAuth();
    if (!assistantEnabled()) return { error: "Assistente não configurado" };
    return { id: await startChat(user.id) };
  } catch (error) {
    if (error instanceof UnauthenticatedError) return { error: error.message };
    console.error("assistant: action failed");
    return { error: "Não consegui abrir a conversa. Tente de novo." };
  }
}

export async function quotaAction() {
  const { user } = await requireAuth();
  return assistantQuota(user.id);
}
