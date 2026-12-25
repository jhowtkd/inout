"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@astryxdesign/core/Button";
import { HStack, VStack } from "@astryxdesign/core/Layout";
import { Text } from "@astryxdesign/core/Text";
import { useToast } from "@astryxdesign/core/Toast";
import { getAgentRunRequestAction, requestAgentRunAction } from "@/app/actions";
import type { AgentRunRequestStatus, AgentRunRequestWithRun } from "@/data/types";
import { formatTime } from "./dates";
import { plural } from "./labels";
import { useActionFeedback } from "./useActionFeedback";

function isLiveStatus(status: AgentRunRequestStatus): boolean {
  return status === "pending" || status === "running";
}

/** The linked run decides the outcome as soon as it ends, even before the worker updates the request row. */
export function effectiveRunRequestStatus(request: AgentRunRequestWithRun): AgentRunRequestStatus {
  if (isLiveStatus(request.status) && request.run && request.run.status !== "running") {
    return request.run.status === "failed" ? "failed" : "done";
  }
  return request.status;
}

/**
 * Status line next to the button: a pending request says it is waiting for the worker instead of
 * spinning forever, a finished one gives the result (new alerts or the failure).
 */
export function agentRunRequestMessage(request: AgentRunRequestWithRun): string {
  switch (effectiveRunRequestStatus(request)) {
    case "pending":
      return `Pedido enviado às ${formatTime(request.requestedAt)}. Aguardando o worker rodar.`;
    case "running":
      return `Rodada em andamento desde ${formatTime(request.run?.startedAt ?? request.requestedAt)}.`;
    case "done": {
      const count = request.run?.alertsOpened ?? 0;
      return count === 0
        ? "Rodada concluída, sem avisos novos"
        : `Rodada concluída: ${plural(count, "aviso novo", "avisos novos")}`;
    }
    case "failed":
      return request.run?.error ? `Falha na rodada: ${request.run.error}` : "Falha na rodada.";
  }
}

/**
 * "Verificar agora" (D4): only the alerts view, for admins, shows it. The click only records a request;
 * the worker runs the manual round on its next beat. While the request is live the button says
 * "Rodando…" and a status line tells pending from running; polling brings the result and refreshes
 * the alerts when the round ends.
 */
export function AgentRunRequestButton({
  initialRequest,
  onRunFinished,
}: {
  initialRequest: AgentRunRequestWithRun | null;
  onRunFinished?: () => void;
}) {
  const runAction = useActionFeedback();
  const showToast = useToast();
  const [request, setRequest] = useState<AgentRunRequestWithRun | null>(initialRequest);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const submittingRef = useRef(false);
  const requestRef = useRef<AgentRunRequestWithRun | null>(initialRequest);
  const finishedRef = useRef(onRunFinished);
  // A newer server prop (page refresh after the action or another visit) wins over local state.
  const [syncedInitial, setSyncedInitial] = useState(initialRequest);
  if (initialRequest !== syncedInitial) {
    setSyncedInitial(initialRequest);
    setRequest(initialRequest);
  }
  useEffect(() => {
    requestRef.current = request;
  }, [request]);
  useEffect(() => {
    finishedRef.current = onRunFinished;
  });

  const effective = request ? effectiveRunRequestStatus(request) : null;
  const busy = isSubmitting || (effective !== null && isLiveStatus(effective));
  const requestId = request?.id ?? null;
  const liveStatus = effective !== null && isLiveStatus(effective) ? effective : null;

  useEffect(() => {
    if (!requestId || !liveStatus) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = (delay: number) => {
      timer = setTimeout(async () => {
        if (cancelled) return;
        let result: Awaited<ReturnType<typeof getAgentRunRequestAction>> | null = null;
        try {
          result = await getAgentRunRequestAction();
        } catch {
          result = null;
        }
        if (cancelled) return;
        if (!result?.ok || !result.data) {
          schedule(4000);
          return;
        }
        const previous = requestRef.current;
        const next = result.data;
        requestRef.current = next;
        setRequest(next);
        const previousStatus = previous ? effectiveRunRequestStatus(previous) : null;
        const nextStatus = effectiveRunRequestStatus(next);
        if (previousStatus !== null && previousStatus !== nextStatus) {
          // A status change re-runs the effect below (new delay or stop); toast only the finish.
          if (isLiveStatus(previousStatus) && !isLiveStatus(nextStatus)) {
            const body = agentRunRequestMessage(next);
            if (nextStatus === "failed") showToast({ body, type: "error" });
            else showToast({ body });
            finishedRef.current?.();
          }
          return;
        }
        if (isLiveStatus(nextStatus)) schedule(nextStatus === "running" ? 2000 : 3000);
      }, delay);
    };
    schedule(3000);
    return () => {
      cancelled = true;
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [requestId, liveStatus, showToast]);

  const requestRun = async () => {
    if (submittingRef.current || busy) return;
    submittingRef.current = true;
    setIsSubmitting(true);
    try {
      const result = await runAction(requestAgentRunAction(), { errorToastId: "agent:run-request" });
      if (result.ok) {
        const next: AgentRunRequestWithRun = { ...result.data, run: null };
        requestRef.current = next;
        setRequest(next);
      }
    } finally {
      submittingRef.current = false;
      setIsSubmitting(false);
    }
  };

  const note = request ? agentRunRequestMessage(request) : null;
  const failed = effective === "failed";

  return (
    <VStack className="inout-alert-check" gap={2} hAlign="end">
      <Button
        size="lg"
        variant="secondary"
        label={busy ? "Rodando…" : "Verificar agora"}
        isDisabled={busy}
        isLoading={isSubmitting}
        onClick={requestRun}
      />
      {note ? (
        <HStack gap={0} vAlign="center" role="status" aria-live="polite">
          <Text type="supporting" color={failed ? "error" : "secondary"}>
            {note}
          </Text>
        </HStack>
      ) : null}
    </VStack>
  );
}
