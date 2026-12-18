"use client";

import { useState } from "react";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { Heading } from "@astryxdesign/core/Heading";
import { HStack, VStack } from "@astryxdesign/core/Layout";
import { List, ListItem } from "@astryxdesign/core/List";
import { StatusDot } from "@astryxdesign/core/StatusDot";
import { Text } from "@astryxdesign/core/Text";
import { useToast } from "@astryxdesign/core/Toast";
import { createCorrectiveTaskAction } from "@/app/actions";
import type { PriorityItem, PriorityTaskItem } from "@/data/types";
import { priorityTone, priorityToneLabel, priorityWhy } from "./priorityCopy";
import { useActionFeedback } from "./useActionFeedback";

export const PRIORITY_HEADING_ID = "priority-queue-heading";

/**
 * "Comece por aqui": the few items the data layer ranked first (src/data/priorities.ts), above the task list.
 * The first one is the one to act on now and carries the primary action; each row says why it is there. The
 * block only points: a task opens in the list below (where its editor lives), and an alert becomes a
 * corrective task. Nothing is ranked here.
 */
export function PriorityBlock({
  items,
  onOpenTask,
  onOpenAlerts,
}: {
  items: PriorityItem[];
  /** Shows the task in the list below, where it can be advanced and edited. */
  onOpenTask: (task: PriorityTaskItem["task"]) => void;
  onOpenAlerts: () => void;
}) {
  const runAction = useActionFeedback();
  const showToast = useToast();
  const [busyAlertId, setBusyAlertId] = useState<string | null>(null);

  if (items.length === 0) return null;

  const fileTask = async (alertId: string) => {
    if (busyAlertId) return;
    setBusyAlertId(alertId);
    const result = await runAction(createCorrectiveTaskAction(alertId), { errorToastId: `alert:task:${alertId}` });
    setBusyAlertId(null);
    if (result.ok) showToast({ body: `Tarefa corretiva criada (${result.data.task.code}).` });
  };

  return (
    <VStack gap={2} role="region" aria-labelledby={PRIORITY_HEADING_ID}>
      <HStack gap={2} vAlign="center" wrap="wrap">
        <Heading level={2} id={PRIORITY_HEADING_ID}>
          Comece por aqui
        </Heading>
        <Text type="supporting" color="secondary">
          Ordenado por prazo, prioridade e alertas do cliente.
        </Text>
      </HStack>
      <Card padding={0}>
        <List hasDividers edge="bleed" density="balanced">
          {items.map((item, index) => {
            const isFirst = index === 0;
            const title = item.kind === "task" ? item.task.title : item.alert.title;
            const key = item.kind === "task" ? `task:${item.task.id}` : `alert:${item.alert.id}`;
            return (
              <ListItem
                key={key}
                align="start"
                startContent={
                  <HStack gap={2} vAlign="center">
                    <Text type="code" color="secondary" hasTabularNumbers>
                      {index + 1}
                    </Text>
                    <StatusDot variant={priorityTone(item)} label={priorityToneLabel(item)} />
                  </HStack>
                }
                label={
                  <HStack gap={2} vAlign="center" wrap="wrap">
                    {item.kind === "task" ? (
                      <Text type="code" color="secondary">
                        {item.task.code}
                      </Text>
                    ) : null}
                    <Text weight={isFirst ? "semibold" : "medium"}>{title}</Text>
                  </HStack>
                }
                description={
                  <Text type="supporting" color="secondary">
                    {priorityWhy(item)}
                  </Text>
                }
                endContent={
                  item.kind === "task" ? (
                    <Button
                      size="sm"
                      variant={isFirst ? "primary" : "ghost"}
                      label="Ver na lista"
                      aria-label={`Ver na lista: ${item.task.code} — ${item.task.title}`}
                      onClick={() => onOpenTask(item.task)}
                    />
                  ) : item.alert.clientId ? (
                    <Button
                      size="sm"
                      variant={isFirst ? "primary" : "ghost"}
                      label="Criar tarefa corretiva"
                      aria-label={`Criar tarefa corretiva: ${item.alert.title}`}
                      isLoading={busyAlertId === item.alert.id}
                      onClick={() => fileTask(item.alert.id)}
                    />
                  ) : (
                    // An alert without a client (a missed round, a missing key) has no task to file
                    <Button
                      size="sm"
                      variant={isFirst ? "primary" : "ghost"}
                      label="Ver alertas"
                      aria-label={`Ver alertas: ${item.alert.title}`}
                      onClick={onOpenAlerts}
                    />
                  )
                }
              />
            );
          })}
        </List>
      </Card>
    </VStack>
  );
}
