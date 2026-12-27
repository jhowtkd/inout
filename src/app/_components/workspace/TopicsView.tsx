"use client";

import { useMemo, useState } from "react";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { CheckboxInput } from "@astryxdesign/core/CheckboxInput";
import { HStack, VStack } from "@astryxdesign/core/Layout";
import { SegmentedControl, SegmentedControlItem } from "@astryxdesign/core/SegmentedControl";
import { Text } from "@astryxdesign/core/Text";
import type { CollectionTopic } from "@/data/types";
import type { AgentNotice } from "./agentNotice";
import { formatDayKeyPlain, toDayKey } from "./dates";
import { formatCount, plural } from "./labels";
import { useChaseDraft } from "./ChaseView";
import { useIsPhone } from "./useViewport";

const taskCount = (rows: CollectionTopic[]) => rows.reduce((sum, row) => sum + row.taskCount, 0);

/** Keep the choice while visiting a count. A different person or client starts with the server's first three. */
export function useTopics(topics: CollectionTopic[] | null, userId: string, slug: string | null, view: string, chasesFailed = false) {
  const scope = userId + ":" + slug;
  const [draft, setDraft] = useState<{ scope: string; ids?: Set<string>; oldest: boolean }>({ scope, oldest: false });
  if (scope !== draft.scope) setDraft({ scope, oldest: false });
  const message = useChaseDraft(scope, view);
  const isPhone = useIsPhone();
  const rows = topics ?? [];
  // Stable sort: on the same São Paulo day the server's order already breaks ties by count and task number.
  const oldest = useMemo(() => (topics ?? [])
    .map((row) => ({ row, day: toDayKey(row.oldestDue) }))
    .sort((a, b) => a.day.localeCompare(b.day))
    .map(({ row }) => row), [topics]);
  const ids = draft.ids ?? new Set(chasesFailed ? [] : rows.filter((row) => !row.chasedByToday).slice(0, 3).map(({ id }) => id));
  const selected = rows.filter(({ id }) => ids.has(id));
  const missing = oldest.slice(0, 2).filter(({ id }) => !ids.has(id));
  const notice: AgentNotice | null = !rows.length || chasesFailed ? null : missing.length ? {
    text: missing.length === 2
      ? `Os dois assuntos mais antigos ficaram de fora: ${missing[0].title} e ${missing[1].title}.`
      : `Um dos assuntos mais antigos ficou de fora: ${missing[0].title}.`,
    action: { view: "topics", label: missing.length === 2 ? "Incluir os dois" : "Incluir" },
  } : { text: rows.length > 1 ? "Os dois assuntos mais antigos estão na seleção." : "O assunto está na seleção." };
  const choose = (ids: Set<string>) => message.beforeReplacing(() => setDraft({ ...draft, ids }));
  return {
    message,
    byCount: rows,
    pin: () => setDraft((current) => current.scope === scope && !current.ids ? { ...current, ids } : current),
    suggested: !chasesFailed && draft.ids === undefined && !rows.some((row) => row.chasedByToday),
    rows: draft.oldest ? oldest : rows,
    ids,
    subtitle: rows.length ? `${plural(rows.length, "assunto espera", "assuntos esperam")} resposta de ${rows[0].clientName}.` : null,
    notice,
    includeOldest: () => choose(new Set([...ids, ...missing.map(({ id }) => id)])),
    toggle(id: string, checked: boolean) {
      const next = new Set(ids);
      if (checked) next.add(id);
      else next.delete(id);
      choose(next);
    },
    orderControl: (
      <SegmentedControl label="Ordem dos assuntos" layout={isPhone ? "fill" : "hug"} size={isPhone ? "lg" : "md"}
        value={draft.oldest ? "oldest" : "most_tasks"} onChange={(value) => setDraft({ ...draft, oldest: value === "oldest" })}>
        <SegmentedControlItem value="most_tasks" label="Mais tarefas" />
        <SegmentedControlItem value="oldest" label="Mais antigos" />
      </SegmentedControl>
    ),
    selected: selected.length,
    counted: taskCount(selected),
    total: taskCount(rows),
  };
}

export function TopicsView({ choice, today, onOpen, onUse }: {
  choice: ReturnType<typeof useTopics>;
  today: string;
  onOpen: (code: string) => void;
  onUse: () => void;
}) {
  const isPhone = useIsPhone();
  if (!choice.rows.length) return <Card>Nada espera o cliente.</Card>;
  return (
    <>
      <Card className="inout-topic-card" padding={0} elevation="high">
        <VStack className="inout-topic-scroll" role="region" aria-label="Lista de assuntos" tabIndex={0}>
          <table className="inout-topics" aria-label="Assuntos">
            <thead><tr><th scope="col">Assunto</th><th scope="col">Tarefas</th><th scope="col">Primeiro prazo</th></tr></thead>
            <tbody>
              {choice.rows.map(({ id, code, title, taskCount, oldestDue, chasedByToday }) => {
                const tasks = plural(taskCount, "tarefa", "tarefas");
                return (
                  <tr key={id}>
                    <th scope="row">
                      <CheckboxInput label={title} value={choice.ids.has(id)} onChange={(checked) => choice.toggle(id, checked)}
                        description={chasedByToday ? `Já cobrado hoje por ${chasedByToday}` : undefined} />
                    </th>
                    <td>
                      <Button variant="ghost" size={isPhone ? "sm" : "lg"} label={isPhone ? tasks : formatCount(taskCount)}
                        aria-label={`Ver ${tasks} de ${title}`} onClick={() => onOpen(code)} />
                    </td>
                    <td>{isPhone ? taskCount === 1 ? "venceu em " : "a primeira venceu em " : null}{formatDayKeyPlain(toDayKey(oldestDue), today)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </VStack>
      </Card>
      <HStack hAlign="between" gap={2} wrap="wrap" className="inout-topic-summary" vAlign="center">
        <VStack gap={1} role="status" aria-atomic="true">
          <Text weight="bold">{plural(choice.selected, "assunto", "assuntos")}</Text>
          <Text color="secondary">{choice.total === 1 ? `${choice.counted} de 1 tarefa` : `${formatCount(choice.counted)} das ${formatCount(choice.total)} tarefas`}</Text>
        </VStack>
        <Button variant="primary" size="lg" label="Usar na mensagem" isDisabled={!choice.selected} onClick={onUse} />
      </HStack>
    </>
  );
}
