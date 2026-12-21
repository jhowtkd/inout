"use client";

import { useState } from "react";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { Heading } from "@astryxdesign/core/Heading";
import { HStack, StackItem, VStack } from "@astryxdesign/core/Layout";
import { List, ListItem } from "@astryxdesign/core/List";
import { StatusDot } from "@astryxdesign/core/StatusDot";
import { Text } from "@astryxdesign/core/Text";
import { useToast } from "@astryxdesign/core/Toast";
import { createCorrectiveTaskAction } from "@/app/actions";
import type { PriorityItem, PriorityTaskItem } from "@/data/types";
import { priorityContext, priorityReasons, priorityTone, priorityToneLabel, priorityWhy } from "./priorityCopy";
import { useActionFeedback } from "./useActionFeedback";
import { useIsPhone } from "./useViewport";

export const PRIORITY_HEADING_ID = "priority-queue-heading";

/**
 * "Comece por aqui": the few items the data layer ranked first (src/data/priorities.ts), above the task list.
 * The first one is highlighted (larger title, context line and the primary action); the others stay compact.
 * The block only points: a task opens in the detail panel (?tarefa=), and an alert becomes a corrective task.
 * Nothing is ranked here.
 */
export function PriorityBlock({
  items,
  today,
  onOpenTask,
  onOpenAlerts,
}: {
  items: PriorityItem[];
  /** The page's São Paulo day, so the year shown beside a deadline matches the one the server ranked with. */
  today: string;
  /** Opens the task in the detail panel, including a child or grandchild task. */
  onOpenTask: (task: PriorityTaskItem["task"]) => void;
  onOpenAlerts: () => void;
}) {
  const runAction = useActionFeedback();
  const showToast = useToast();
  const isPhone = useIsPhone();
  const [busyAlertId, setBusyAlertId] = useState<string | null>(null);

  if (items.length === 0) return null;

  const fileTask = async (alertId: string) => {
    if (busyAlertId) return;
    setBusyAlertId(alertId);
    const result = await runAction(createCorrectiveTaskAction(alertId), { errorToastId: `alert:task:${alertId}` });
    setBusyAlertId(null);
    if (result.ok) showToast({ body: `Tarefa corretiva criada (${result.data.task.code}).` });
  };

  if (isPhone) {
    return (
      <VStack gap={2} role="region" aria-labelledby={PRIORITY_HEADING_ID}>
        <Heading level={2} id={PRIORITY_HEADING_ID}>
          Comece por aqui
        </Heading>
        <VStack gap={2}>
          {items.map((item, index) => {
            const isFirst = index === 0;
            const title = item.kind === "task" ? item.task.title : item.alert.title;
            const key = item.kind === "task" ? `task:${item.task.id}` : `alert:${item.alert.id}`;
            return (
              <Card key={key} padding={isFirst ? 4 : 3}>
                <VStack gap={3}>
                  <HStack gap={2} vAlign="start">
                    {isFirst ? (
                      <Text size="xl" color="secondary" hasTabularNumbers>
                        {index + 1}
                      </Text>
                    ) : (
                      <Text type="code" color="secondary" hasTabularNumbers>
                        {index + 1}
                      </Text>
                    )}
                    <StatusDot variant={priorityTone(item)} label={priorityToneLabel(item)} />
                    <StackItem size="fill">
                      <VStack gap={1}>
                        {isFirst ? (
                          <Text as="h3" size="xl" weight="semibold">
                            {title}
                          </Text>
                        ) : (
                          <HStack gap={1.5} vAlign="center" wrap="wrap">
                            {item.kind === "task" ? (
                              <Text type="code" color="secondary">
                                {item.task.code}
                              </Text>
                            ) : null}
                            <Text weight="medium">{title}</Text>
                          </HStack>
                        )}
                        <Text type="supporting" color="secondary">
                          {isFirst ? priorityContext(item, today) : priorityWhy(item, today)}
                        </Text>
                        {isFirst ? <Text type="supporting">{priorityReasons(item, today)}</Text> : null}
                      </VStack>
                    </StackItem>
                  </HStack>
                  {item.kind === "task" ? (
                    <Button
                      size="lg"
                      width="100%"
                      variant={isFirst ? "primary" : "secondary"}
                      label="Abrir"
                      aria-label={`Abrir: ${item.task.code} — ${item.task.title}`}
                      onClick={() => onOpenTask(item.task)}
                    />
                  ) : item.alert.clientId ? (
                    <Button
                      size="lg"
                      width="100%"
                      variant={isFirst ? "primary" : "secondary"}
                      label="Criar tarefa corretiva"
                      aria-label={`Criar tarefa corretiva: ${item.alert.title}`}
                      isLoading={busyAlertId === item.alert.id}
                      onClick={() => fileTask(item.alert.id)}
                    />
                  ) : (
                    <Button
                      size="lg"
                      width="100%"
                      variant={isFirst ? "primary" : "secondary"}
                      label="Ver alertas"
                      aria-label={`Ver alertas: ${item.alert.title}`}
                      onClick={onOpenAlerts}
                    />
                  )}
                </VStack>
              </Card>
            );
          })}
        </VStack>
      </VStack>
    );
  }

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
                itemKey={key}
                align="start"
                startContent={
                  <HStack gap={2} vAlign="center">
                    {isFirst ? (
                      <Text size="xl" color="secondary" hasTabularNumbers>
                        {index + 1}
                      </Text>
                    ) : (
                      <Text type="code" color="secondary" hasTabularNumbers>
                        {index + 1}
                      </Text>
                    )}
                    <StatusDot variant={priorityTone(item)} label={priorityToneLabel(item)} />
                  </HStack>
                }
                label={
                  isFirst ? (
                    <Text as="h3" size="xl" weight="semibold">
                      {title}
                    </Text>
                  ) : (
                    <HStack gap={2} vAlign="center" wrap="wrap">
                      {item.kind === "task" ? (
                        <Text type="code" color="secondary">
                          {item.task.code}
                        </Text>
                      ) : null}
                      <Text weight="medium">{title}</Text>
                    </HStack>
                  )
                }
                description={
                  isFirst ? (
                    <VStack gap={1}>
                      <Text type="supporting" color="secondary">
                        {priorityContext(item, today)}
                      </Text>
                      <Text type="supporting">{priorityReasons(item, today)}</Text>
                    </VStack>
                  ) : (
                    <Text type="supporting" color="secondary">
                      {priorityWhy(item, today)}
                    </Text>
                  )
                }
                endContent={
                  item.kind === "task" ? (
                    <Button
                      size="sm"
                      variant={isFirst ? "primary" : "secondary"}
                      label="Abrir"
                      aria-label={`Abrir: ${item.task.code} — ${item.task.title}`}
                      onClick={() => onOpenTask(item.task)}
                    />
                  ) : item.alert.clientId ? (
                    <Button
                      size="sm"
                      variant={isFirst ? "primary" : "secondary"}
                      label="Criar tarefa corretiva"
                      aria-label={`Criar tarefa corretiva: ${item.alert.title}`}
                      isLoading={busyAlertId === item.alert.id}
                      onClick={() => fileTask(item.alert.id)}
                    />
                  ) : (
                    // An alert without a client (a missed round, a missing key) has no task to file
                    <Button
                      size="sm"
                      variant={isFirst ? "primary" : "secondary"}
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
