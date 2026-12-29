"use client";

import { useEffect, useState } from "react";
import type { AskResult } from "@/app/api/assistant/ask/route";
import { newChatAction, quotaAction } from "@/app/assistant-actions";
import type { AssistantQuota, Chat } from "@/assistant/history";

const offline = "Não consegui conectar. Atualize a página e tente de novo.";

export interface AssistantOptions {
  /** Questions left in the rolling hour; the workspace owns it so the overview refresh shares it. */
  quota?: AssistantQuota | null;
  onQuota?: (quota: AssistantQuota) => void;
}

// Keep the state above the responsive panel: closing a sheet doesn't drop an in-flight reply.
export function useAssistant(
  initial: Chat | null,
  screen: { client: string | null; front: string | null },
  options?: AssistantOptions,
) {
  const [chat, setChat] = useState(initial);
  // The page could not read the conversation at first (#167), and now it did.
  if (!chat && initial) setChat(initial);
  const [draft, setDraft] = useState("");
  const [pending, setPending] = useState<string | null>(null);
  const [resetting, setResetting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [localQuota, setLocalQuota] = useState<AssistantQuota | null>(options?.quota ?? null);
  const controlled = options?.onQuota !== undefined;
  const quota = controlled ? (options?.quota ?? null) : localQuota;
  const busy = pending !== null || resetting;

  const applyQuota = options?.onQuota ?? setLocalQuota;
  useEffect(() => {
    if (!quota || quota.remaining > 0) return;
    let cancelled = false;
    const delay = Date.parse(quota.resetAt ?? "") - Date.now();
    let timer = setTimeout(checkQuota, Number.isFinite(delay) ? Math.max(0, delay) : 30_000);

    async function checkQuota() {
      // Another tab may already have spent the slot. Only the server can confirm it.
      const next = await quotaAction().catch(() => null);
      if (cancelled) return;
      if (next && (next.remaining > 0 || Date.parse(next.resetAt ?? "") > Date.now())) {
        applyQuota(next);
      } else {
        timer = setTimeout(checkQuota, 30_000);
      }
    }

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [quota, applyQuota]);

  async function submit(value: string) {
    const question = value.trim();
    if (!chat || busy || !question) return;
    if (quota !== null && quota.remaining <= 0) return;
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
      // A Server Action would queue task edits behind the model's response.
      const response = await fetch("/api/assistant/ask", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        redirect: "error",
        body: JSON.stringify({ question, screen, id: chat.id }),
      });
      const result: AskResult = await response.json();
      if (result.quota) applyQuota(result.quota);
      if (!result.id) {
        if (result.quota?.remaining !== 0) setError(result.error ?? offline);
        setDraft(question);
        return;
      }
      const turn = {
        question,
        answer: result.answer,
        error: result.error,
        createdAt: new Date(),
        // The answer that just arrived is revealed in this tab; history stays static.
        reveal: result.answer !== null,
      };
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
    turns: chat.turns, draft, edit, pending, busy, submit, reset, quota,
    error: draft.length > 2000 ? "Use até 2.000 caracteres." : error,
  };
}
