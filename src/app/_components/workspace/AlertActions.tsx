"use client";

import { useState } from "react";
import { Button } from "@astryxdesign/core/Button";
import { HStack } from "@astryxdesign/core/Layout";
import { Text } from "@astryxdesign/core/Text";
import { useToast } from "@astryxdesign/core/Toast";
import { acknowledgeAlertAction, createCorrectiveTaskAction } from "@/app/actions";
import type { AgentAlertListItem } from "@/data/types";
import { useActionFeedback } from "./useActionFeedback";

/**
 * The one row of actions of an alert, shared by the Companion banners and the alerts view: file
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
  onOpenAccount: (alert: AgentAlertListItem, onChanged?: () => void) => void;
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
    <HStack gap={2} wrap="wrap">
      {alert.createdTaskId ? (
        <HStack gap={1.5} vAlign="center">
          {alert.createdTaskCode ? (
            <Text type="code" color="secondary">
              {alert.createdTaskCode}
            </Text>
          ) : null}
          <Button
            size="sm"
            variant="secondary"
            label="Abrir tarefa"
            isDisabled={!alert.createdTaskCode || !onOpenTask}
            onClick={() => {
              if (alert.createdTaskCode) onOpenTask?.(alert.createdTaskCode);
            }}
          />
        </HStack>
      ) : alert.state !== "resolved" && alert.clientId ? (
        <Button size="sm" variant="secondary" label="Criar tarefa corretiva" isLoading={busy === "task"} onClick={fileTask} />
      ) : null}
      {alert.state === "open" ? (
        <Button size="sm" variant="secondary" label="Marcar como visto" isLoading={busy === "seen"} onClick={markSeen} />
      ) : null}
      {alert.clientId && alert.adAccountId ? (
        <Button size="sm" variant="ghost" label="Abrir conta" onClick={() => onOpenAccount(alert, onActionDone)} />
      ) : alert.clientSlug ? (
        <Button size="sm" variant="ghost" label="Abrir cliente" onClick={() => onOpenClient(alert.clientSlug!)} />
      ) : null}
    </HStack>
  );
}
