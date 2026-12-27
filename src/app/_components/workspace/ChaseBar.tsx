"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@astryxdesign/core/Button";
import { HStack, VStack } from "@astryxdesign/core/Layout";
import { Text } from "@astryxdesign/core/Text";
import { registerClientChaseAction, undoClientChaseAction } from "@/app/actions";
import { chaseLink, type chaseMessage } from "./chaseMessage";
import type { useTopics } from "./TopicsView";

type Receipt = { key: string; eventIds: string[]; undoWindow: number };
type Feedback = { text: string; retry?: () => void; error?: boolean; key?: string };

/** Opening with the noopener feature always returns null, even on success. Detach the blank
 * window first so we can distinguish a blocked popup before handing it the destination. */
function openDraft(url: string) {
  if (url.startsWith("mailto:")) {
    const link = document.createElement("a");
    link.href = url;
    link.click();
    return;
  }
  const popup = window.open("about:blank", "_blank");
  if (!popup) throw Error();
  popup.opener = null;
  popup.location.replace(url);
}

export function ChaseBar({ choice, value }: {
  choice: ReturnType<typeof useTopics>;
  value: ReturnType<typeof chaseMessage>;
}) {
  const { channel } = choice.message;
  const [receipt, setReceipt] = useState<Receipt>();
  const [feedback, setFeedback] = useState<Feedback>();
  const [busy, setBusy] = useState(false);
  const status = useRef<HTMLDivElement>(null);
  const selected = choice.byCount.filter(({ id }) => choice.ids.has(id));
  const topics = selected.map(({ id }) => id);
  const tasks = selected.flatMap((row) => row.taskIds ?? []);
  const key = JSON.stringify([topics, tasks, channel, value.subject, value.body]);
  const current = feedback?.key && feedback.key !== key ? undefined : feedback;
  const url = chaseLink(channel, value);
  const disabled = busy || !topics.length || !value.body.trim();

  useEffect(() => {
    if (!receipt?.undoWindow) return;
    const timer = setTimeout(() => setReceipt({ ...receipt, undoWindow: 0 }), receipt.undoWindow);
    return () => clearTimeout(timer);
  }, [receipt]);
  useEffect(() => {
    if (!current || !status.current) return;
    status.current.focus({ preventScroll: true });
    status.current.scrollIntoView?.({ block: "nearest" });
  }, [current]);

  async function record(action: string) {
    setBusy(true);
    try {
      const result = await registerClientChaseAction(topics, channel, tasks).catch(() => null);
      if (result?.ok) {
        setReceipt({ key, ...result.data });
        setFeedback({ key, text: `${action}. Data registrada.` });
      } else {
        setFeedback({
          text: `${action}, mas a data não foi registrada. ${result?.error ?? ""}`,
          key, error: true,
          retry: () => void record(action),
        });
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleMessage(copy: boolean) {
    if (disabled) return;
    if (!copy && !url) {
      setFeedback({ key, text: "Texto longo demais para abrir neste canal. Encurte a mensagem ou use Copiar.", error: true });
      return;
    }
    setBusy(true);
    try {
      if (copy) await navigator.clipboard.writeText(value.subject ? `${value.subject}\n\n${value.body}` : value.body);
      else openDraft(url!);
    } catch {
      setFeedback({ key, text: copy ? "Não foi possível copiar a mensagem." : "Não foi possível abrir a mensagem. Verifique o bloqueio de janelas.", error: true });
      setBusy(false);
      return;
    }
    choice.pin();
    const action = copy ? "Mensagem copiada" : "Mensagem aberta";
    if (receipt?.key === key) {
      setFeedback({ key, text: `${action}. Data já registrada.` });
      setBusy(false);
    } else await record(action);
  }

  async function undo() {
    if (!receipt || busy) return;
    setBusy(true);
    const result = await undoClientChaseAction(receipt.eventIds).catch(() => null);
    setBusy(false);
    if (result?.ok) {
      setReceipt(undefined);
      setFeedback({ text: "Registro desfeito." });
    } else setFeedback({ text: result?.error ?? "Não foi possível desfazer. Tente de novo.", error: true });
  }

  return (
    <VStack className="inout-chase-bar" gap={2}>
      <HStack hAlign="between" vAlign="center" wrap="wrap" gap={2}>
        <VStack gap={1}>
          <Text weight="bold">Você confere e envia</Text>
          <Text color="secondary">Ao copiar ou abrir, a data fica registrada.</Text>
        </VStack>
        <HStack gap={2} wrap="wrap">
          <Button variant="secondary" size="lg" label="Copiar" isDisabled={disabled} onClick={() => void handleMessage(true)} />
          <Button variant="primary" size="lg" label={channel === "email" ? "Abrir no e-mail" : "Abrir no WhatsApp"}
            isDisabled={disabled} onClick={() => void handleMessage(false)} />
        </HStack>
      </HStack>
      {current ? (
        <HStack ref={status} tabIndex={-1} role={current.error ? "alert" : "status"} gap={2} vAlign="center" hAlign="between">
          <Text color={current.error ? "error" : "secondary"}>{current.text}</Text>
          {current.retry ? <Button label="Tentar de novo" size="lg" isDisabled={busy} onClick={current.retry} /> : null}
          {receipt?.undoWindow && receipt.key === key ? <Button label="Desfazer" size="lg" isDisabled={busy} onClick={() => void undo()} /> : null}
        </HStack>
      ) : null}
    </VStack>
  );
}
