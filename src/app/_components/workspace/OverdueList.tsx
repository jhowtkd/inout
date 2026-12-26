"use client";

import { useState } from "react";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { HStack, VStack } from "@astryxdesign/core/Layout";
import { List, ListItem } from "@astryxdesign/core/List";
import { Text } from "@astryxdesign/core/Text";
import { VisuallyHidden } from "@astryxdesign/core/VisuallyHidden";
import { TASK_GROUP_PAGE_SIZE, type OverdueHolder, type OverdueSlice, type TaskLine } from "@/data/types";
import { STATUS_LABELS, formatCount } from "./labels";
import { StageMark } from "./StageMark";
import { dueWords } from "./todayCopy";
import { useLoadMoreFocus } from "./useLoadMoreFocus";
import { useIsPhone } from "./useViewport";

const SLICE_LABELS: Record<OverdueSlice, string | null> = {
  todas: null,
  ate7: "há até 7 dias",
  "8a30": "de 8 a 30 dias",
  mais30: "há mais de 30 dias",
};

const HOLDER_LABELS: Record<OverdueHolder, string> = { agency: "com a agência", client: "com o cliente" };

/** Header subtitle of the overdue list: how many, which slice and whose, in the words of the "Hoje" view. */
export function overdueSubtitle(
  total: number,
  slice: OverdueSlice,
  isAgencyWide: boolean,
  isScoped = false,
  holder?: OverdueHolder,
  topic?: string,
): string {
  // A list cut to some clients is everyone's work there, not the whole agency's.
  const whose = !isAgencyWide ? "atribuídas a você" : isScoped ? "de toda a equipe" : "na agência toda";
  return [
    `${formatCount(total)} ${total === 1 ? "tarefa atrasada" : "tarefas atrasadas"}`,
    holder ? HOLDER_LABELS[holder] : null,
    SLICE_LABELS[slice],
    topic ? `assunto ${topic}` : null,
    `${whose}, contando subtarefas`,
  ]
    .filter(Boolean)
    .join(" · ");
}

/**
 * The tasks behind a number of the "Hoje" view or of Diretoria. Flat on purpose: a subtask is a line of its own, as it is in
 * the count. A line opens the detail panel, where the task is edited and advanced. The list comes whole and is shown 50 at a time.
 */
export function OverdueList({
  tasks,
  today,
  onOpenTask,
  backLabel,
  onBack,
  emptyText = "Nenhuma tarefa atrasada neste recorte.",
}: {
  tasks: readonly TaskLine[];
  today: string;
  onOpenTask: (code: string) => void;
  /** Names the screen the list was opened from. */
  backLabel: string;
  onBack: () => void;
  emptyText?: string;
}) {
  const isPhone = useIsPhone();
  const [shown, setShown] = useState(TASK_GROUP_PAGE_SIZE);
  const { announcement, afterBatchLoaded } = useLoadMoreFocus<never>();
  const left = tasks.length - shown;
  const showMore = () => {
    setShown(shown + TASK_GROUP_PAGE_SIZE);
    afterBatchLoaded(tasks[shown].id, Math.min(left, TASK_GROUP_PAGE_SIZE));
  };
  return (
    <VStack gap={3} paddingBlockEnd={6}>
      <HStack>
        <Button size={isPhone ? "lg" : "sm"} variant="secondary" label={backLabel} onClick={onBack} />
      </HStack>
      {tasks.length === 0 ? (
        <Card padding={4}>
          <Text color="secondary">{emptyText}</Text>
        </Card>
      ) : (
        <Card padding={0}>
          <List hasDividers edge="bleed" density="balanced">
            {tasks.slice(0, shown).map((task) => (
              <ListItem
                key={task.id}
                data-task-row-id={task.id}
                align="start"
                startContent={<StageMark status={task.status} />}
                label={task.title}
                // A Text wraps: a plain string is cut to one line, and on a phone that hides the parent task.
                description={
                  <Text type="supporting" color="secondary">
                    {[
                      task.clientName,
                      dueWords(task.dueAt, today),
                      task.code,
                      STATUS_LABELS[task.status],
                      task.parentTitle ? `subtarefa de ${task.parentTitle}` : null,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </Text>
                }
                onClick={() => onOpenTask(task.code)}
              />
            ))}
          </List>
        </Card>
      )}
      <VisuallyHidden role="status">{announcement}</VisuallyHidden>
      {left > 0 ? (
        <Button size="lg" variant="secondary" label={`Mostrar mais (${formatCount(left)})`} onClick={showMore} />
      ) : null}
    </VStack>
  );
}
