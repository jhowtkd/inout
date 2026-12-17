"use client";

import { useState } from "react";
import { askAction, newChatAction } from "@/app/assistant-actions";
import type { Chat } from "@/assistant/history";

const offline = "Não consegui conectar. Atualize a página e tente de novo.";

// Keep the state above the responsive panel: closing a sheet doesn't drop an in-flight reply.
export function useAssistant(initial: Chat | null, screen: { client: string | null; front: string | null }) {
  const [chat, setChat] = useState(initial);
  const [draft, setDraft] = useState("");
  const [pending, setPending] = useState<string | null>(null);
  const [resetting, setResetting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const busy = pending !== null || resetting;

  async function submit(value: string) {
    const question = value.trim();
    if (!chat || busy || !question) return;
    if (question.length > 2000) {
      // ChatComposer clears immediately after onSubmit, even on validation failure.
      await Promise.resolve();
      setDraft(question);
      return;
    }
    setPending(question);
    setError(null);
    setDraft("");
    try {
      const result = await askAction({ question, screen, id: chat.id });
      if (!result.id) {
        setError(result.error ?? offline);
        setDraft(question);
        return;
      }
      const turn = { question, answer: result.answer, error: result.error, createdAt: new Date() };
      setChat({ id: result.id, turns: [...chat.turns, turn].slice(-50) });
    } catch {
      setError(offline);
      setDraft(question);
    } finally {
      setPending(null);
    }
  }

  async function reset() {
    if (busy || !chat) return;
    setResetting(true);
    setError(null);
    try {
      const result = await newChatAction();
      if ("error" in result) return setError(result.error);
      setChat({ id: result.id, turns: [] });
      setDraft("");
    } catch {
      setError(offline);
    } finally {
      setResetting(false);
    }
  }

  function edit(value: string) {
    setDraft(value);
    setError(null);
  }

  return chat && {
    turns: chat.turns, draft, edit, pending, busy, submit, reset,
    error: draft.length > 2000 ? "Use até 2.000 caracteres." : error,
  };
}
