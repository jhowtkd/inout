"use client";

import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { HStack, VStack } from "@astryxdesign/core/Layout";
import { List, ListItem } from "@astryxdesign/core/List";
import { StatusDot } from "@astryxdesign/core/StatusDot";
import { Text } from "@astryxdesign/core/Text";
import { formatDayKeyCompact } from "@/agent/calendar";
import type { OverdueHolder, OverdueSlice, OverdueTask } from "@/data/types";
import { toDayKey } from "./dates";
import { STATUS_LABELS, formatCount } from "./labels";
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
): string {
  // A list cut to some clients is everyone's work there, not the whole agency's.
  const whose = !isAgencyWide ? "atribuídas a você" : isScoped ? "de toda a equipe" : "na agência toda";
  return [
    `${formatCount(total)} ${total === 1 ? "tarefa atrasada" : "tarefas atrasadas"}`,
    holder ? HOLDER_LABELS[holder] : null,
    SLICE_LABELS[slice],
    `${whose}, contando subtarefas`,
  ]
    .filter(Boolean)
    .join(" · ");
}

/**
 * The tasks behind a number of the "Hoje" view or of Diretoria. Flat on purpose: a subtask is a line of its own, as it is in
 * the count. A line opens the detail panel, where the task is edited and advanced.
 */
export function OverdueList({
  tasks,
  today,
  onOpenTask,
  backLabel,
  onBack,
}: {
  tasks: readonly OverdueTask[];
  today: string;
  onOpenTask: (code: string) => void;
  /** Names the screen the list was opened from. */
  backLabel: string;
  onBack: () => void;
}) {
  const isPhone = useIsPhone();
  return (
    <VStack gap={3} paddingBlockEnd={6}>
      <HStack>
        <Button size={isPhone ? "lg" : "sm"} variant="secondary" label={backLabel} onClick={onBack} />
      </HStack>
      {tasks.length === 0 ? (
        <Card padding={4}>
          <Text color="secondary">Nenhuma tarefa atrasada neste recorte.</Text>
        </Card>
      ) : (
        <Card padding={0}>
          <List hasDividers edge="bleed" density="balanced">
            {tasks.map((task) => (
              <ListItem
                key={task.id}
                align="start"
                startContent={<StatusDot variant="error" label="Atrasada" />}
                label={task.title}
                // A Text wraps: a plain string is cut to one line, and on a phone that hides the parent task.
                description={
                  <Text type="supporting" color="secondary">
                    {[
                      task.clientName,
                      `venceu ${formatDayKeyCompact(toDayKey(new Date(task.dueAt)), today)}`,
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
    </VStack>
  );
}
