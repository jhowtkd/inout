"use client";

import { useState } from "react";
import { Button } from "@astryxdesign/core/Button";
import { HStack } from "@astryxdesign/core/Layout";
import { useToast } from "@astryxdesign/core/Toast";
import { acknowledgeAlertAction, createCorrectiveTaskAction } from "@/app/actions";
import type { AgentAlertListItem } from "@/data/types";
import { useActionFeedback } from "./useActionFeedback";

/**
 * The actions of an alert, the main one first: file
 * the corrective task (once, in the alert client), mark as seen (while open) and open what the alert is
 * about: its ad account when one is linked, only the client otherwise. Alerts without a client (a missed
 * round) only carry the seen action.
 */
export function AlertActions({
  alert,
  onOpenClient,
  onOpenAccount,
  onOpenTask,
  onActionDone,
}: {
  alert: AgentAlertListItem;
  onOpenClient: (slug: string) => void;
  /** Shows the ad account linked to the alert, without leaving the current view. */
  onOpenAccount: (alert: AgentAlertListItem) => void;
  /** Opens the corrective task already linked to the alert in the detail panel. */
  onOpenTask?: (taskCode: string) => void;
  /** Called after a successful action, so a locally fetched list can reload and show the result. */
  onActionDone?: () => void;
}) {
  const runAction = useActionFeedback();
  const showToast = useToast();
  const [busy, setBusy] = useState<"task" | "seen" | null>(null);

  const fileTask = async () => {
    if (busy) return;
    setBusy("task");
    const result = await runAction(createCorrectiveTaskAction(alert.id), {
      errorToastId: `alert:task:${alert.id}`,
    });
    setBusy(null);
    if (result.ok) {
      showToast({ body: `Tarefa corretiva criada (${result.data.task.code}).` });
      onActionDone?.();
    }
  };

  const markSeen = async () => {
    if (busy) return;
    setBusy("seen");
    const result = await runAction(acknowledgeAlertAction(alert.id), {
      errorToastId: `alert:seen:${alert.id}`,
    });
    setBusy(null);
    if (result.ok) {
      showToast({ body: "Aviso marcado como visto." });
      onActionDone?.();
    }
  };

  return (
    <HStack className="inout-alert-actions" gap={3} vAlign="center" wrap="wrap">
      {alert.createdTaskId ? (
        <Button
          data-main=""
          size="lg"
          variant="primary"
          label={alert.createdTaskCode ? `Abrir tarefa ${alert.createdTaskCode}` : "Abrir tarefa"}
          isDisabled={!alert.createdTaskCode || !onOpenTask}
          onClick={() => {
            if (alert.createdTaskCode) onOpenTask?.(alert.createdTaskCode);
          }}
        />
      ) : alert.state !== "resolved" && alert.clientId ? (
        <Button
          data-main=""
          size="lg"
          variant="primary"
          label="Criar tarefa corretiva"
          isLoading={busy === "task"}
          onClick={fileTask}
        />
      ) : null}
      {alert.clientId && alert.adAccountId ? (
        <Button size="lg" variant="secondary" label="Abrir conta" onClick={() => onOpenAccount(alert)} />
      ) : alert.clientSlug ? (
        <Button size="lg" variant="secondary" label="Abrir cliente" onClick={() => onOpenClient(alert.clientSlug!)} />
      ) : null}
      {alert.state === "open" ? (
        <Button size="lg" variant="ghost" label="Marcar como visto" isLoading={busy === "seen"} onClick={markSeen} />
      ) : null}
    </HStack>
  );
}
