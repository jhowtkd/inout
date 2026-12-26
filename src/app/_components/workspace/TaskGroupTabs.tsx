"use client";

import type { ReactNode } from "react";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { EmptyState } from "@astryxdesign/core/EmptyState";
import { Heading } from "@astryxdesign/core/Heading";
import { HStack, VStack } from "@astryxdesign/core/Layout";
import { List, ListItem } from "@astryxdesign/core/List";
import { Tab, TabList } from "@astryxdesign/core/TabList";
import { Text } from "@astryxdesign/core/Text";
import { VisuallyHidden } from "@astryxdesign/core/VisuallyHidden";
import { STALLED_AFTER_DAYS, TASK_COUNT_GROUPS, type TaskCountGroup, type TaskGroupList, type TaskGroupListInput, type TaskLine } from "@/data/types";
import { NoResultsState } from "./EmptyStates";
import { formatCount, plural } from "./labels";
import { StageMark } from "./StageMark";
import { GROUP_TITLES, STALLED_TITLE, dueWords } from "./todayCopy";
import { useTaskGroupList } from "./useTaskGroupList";
import { useIsPhone } from "./useViewport";

/** What the order of each group is, as the title of its list. */
const ORDER_TITLES: Record<TaskCountGroup, string> = {
  overdue: "Mais recentes",
  upcoming: "Do prazo mais próximo",
  undated: "Criadas por último",
  with_client: "Do prazo mais antigo",
};

const EMPTY_TITLES: Record<TaskCountGroup, string> = {
  overdue: "Nada atrasado com a agência",
  upcoming: "Nenhum prazo pela frente",
  undated: "Nenhuma tarefa sem prazo",
  with_client: "Nada esperando o cliente",
};

/** Stands in while Tarefas is the list by stage, so "Filtrar" stays mounted between the two ways of seeing it. */
const NO_GROUPS: TaskGroupList = {
  today: "",
  counts: { overdue: 0, upcoming: 0, undated: 0, with_client: 0 },
  group: "overdue",
  lines: [],
  urgentOnTop: 0,
  stalled: 0,
};

function TaskLineRow({
  line,
  today,
  isFirst,
  hidesUndated,
  onOpenTask,
}: {
  line: TaskLine;
  today: string;
  /** In the group of tasks with no deadline, the tab already says so. */
  hidesUndated: boolean;
  isFirst: boolean;
  onOpenTask: (code: string) => void;
}) {
  return (
    <ListItem
      className="inout-group-row"
      data-task-row-id={line.id}
      startContent={<StageMark status={line.status} isHighlighted={isFirst} />}
      label={
        <Text size="lg" weight="bold">
          {line.title}
        </Text>
      }
      description={
        <Text color="secondary">
          {line.parentTitle ? `${line.clientName} · subtarefa de ${line.parentTitle}` : line.clientName}
        </Text>
      }
      endContent={hidesUndated ? undefined : <Text color="secondary">{dueWords(line.dueAt, today)}</Text>}
      onClick={() => onOpenTask(line.code)}
    />
  );
}

/**
 * Tarefas (#171): one group at a time, with the count of the four. A row opens the task, where it is edited and
 * advanced. Late work is a date in neutral text. Without `landed` it is the list by stage (`children`), under the
 * same "Filtrar" and applied filters.
 */
export function TaskGroupTabs({
  landed,
  filter,
  today: browserToday,
  requestedGroup,
  isAgencyWide,
  hasFilter,
  isNavigating,
  onSelectGroup,
  onOpenTask,
  onShowByStage,
  onShowByGroup,
  onShowStalled,
  onClearFilters,
  filterButton,
  appliedFilters,
  total,
  children,
}: {
  landed: TaskGroupList | null;
  /** The client, front, stage, lateness and search in use, which "Mostrar mais" repeats. */
  filter: Omit<TaskGroupListInput, "group" | "shown">;
  /** The day of the browser: once it is another one, the list is read again. */
  today: string;
  /** The tab just pressed, while its list does not come. */
  requestedGroup?: TaskCountGroup;
  isAgencyWide: boolean;
  hasFilter: boolean;
  isNavigating: boolean;
  onSelectGroup: (group: TaskCountGroup) => void;
  onOpenTask: (code: string) => void;
  onShowByStage: () => void;
  onShowByGroup?: () => void;
  /** Opens the forgotten tasks, with the other filters as they are. */
  onShowStalled?: () => void;
  onClearFilters: () => void;
  /** "Filtrar", at the end of the tabs; on the phone it sits beside the title. */
  filterButton?: ReactNode;
  appliedFilters?: ReactNode;
  /** How many tasks the filters leave, in words: said once the list comes. */
  total?: string;
  children?: ReactNode;
}) {
  const isPhone = useIsPhone();
  const { list, showMore, isLoadingMore, hasFailed, announcement, retryRef } = useTaskGroupList(
    landed ?? NO_GROUPS,
    filter,
    landed ? browserToday : NO_GROUPS.today,
  );
  const { group, counts, lines, urgentOnTop, stalled, today } = list;
  const left = counts[group] - lines.length;
  const isAllEmpty = TASK_COUNT_GROUPS.every((key) => counts[key] === 0);
  const sections = [
    { title: "Urgentes", lines: lines.slice(0, urgentOnTop) },
    { title: ORDER_TITLES[group], lines: lines.slice(urgentOnTop) },
  ].filter((section) => section.lines.length > 0);

  let body: ReactNode;
  if (isAllEmpty && hasFilter) {
    body = <NoResultsState onClear={onClearFilters} />;
  } else if (isAllEmpty) {
    body = (
      <EmptyState
        headingLevel={2}
        title={isAgencyWide ? "Nenhuma tarefa aberta" : "Nenhuma tarefa está com você"}
        description={
          isAgencyWide
            ? 'Crie uma em "Nova tarefa". As concluídas estão em "Ver por etapa".'
            : 'Quando alguém escolher você como responsável, a tarefa aparece aqui. As da equipe estão em "Ver por etapa".'
        }
        actions={<Button variant="secondary" size="lg" label="Ver por etapa" onClick={onShowByStage} />}
      />
    );
  } else if (lines.length === 0) {
    body = (
      <EmptyState
        headingLevel={2}
        title={hasFilter ? "Nenhuma tarefa deste grupo com esses filtros" : EMPTY_TITLES[group]}
        description="As outras abas mostram o que há nos demais grupos."
      />
    );
  } else {
    body = (
      <>
        {group === "overdue" && stalled > 0 && filter.late !== "paradas" ? (
          <Card padding={isPhone ? 4 : 3}>
            <HStack className="inout-group-foot" hAlign="between" vAlign="center" gap={3} wrap="wrap" paddingInline={isPhone ? 0 : 2}>
              <VStack gap={0.5}>
                <Text weight="bold">{STALLED_TITLE}</Text>
                <Text color="secondary">Não iniciadas, vencidas há mais de {STALLED_AFTER_DAYS} dias</Text>
              </VStack>
              <Button
                variant="secondary"
                size="lg"
                label={`${STALLED_TITLE}: ver ${plural(stalled, "tarefa", "tarefas")}`}
                onClick={onShowStalled}
              >
                Ver {plural(stalled, "tarefa", "tarefas")}
              </Button>
            </HStack>
          </Card>
        ) : null}
        {sections.map((section, index) => (
          <VStack key={section.title} as="section" gap={3} aria-label={section.title}>
            <Heading level={2} className="inout-today-heading">
              {section.title}
            </Heading>
            <Card padding={0} elevation={index === 0 ? "high" : undefined}>
              <List hasDividers edge="bleed" density="balanced">
                {section.lines.map((line, position) => (
                  <TaskLineRow
                    key={line.id}
                    line={line}
                    today={today}
                    hidesUndated={group === "undated"}
                    isFirst={index === 0 && position === 0}
                    onOpenTask={onOpenTask}
                  />
                ))}
              </List>
            </Card>
          </VStack>
        ))}
        <Card padding={isPhone ? 4 : 3}>
          <HStack className="inout-group-foot" hAlign="between" vAlign="center" gap={3} wrap="wrap" paddingInline={isPhone ? 0 : 2}>
            <Text color="secondary">
              {hasFailed ? "Não foi possível carregar mais tarefas." : `${formatCount(counts[group])} neste grupo`}
            </Text>
            {left > 0 ? (
              <Button
                ref={retryRef}
                variant="secondary"
                size="lg"
                width={isPhone ? "100%" : undefined}
                label={hasFailed ? "Tentar de novo" : `Mostrar mais (${formatCount(left)})`}
                isLoading={isLoadingMore}
                onClick={showMore}
              />
            ) : null}
          </HStack>
        </Card>
      </>
    );
  }

  return (
    <VStack gap={5} paddingBlockEnd={6}>
      <HStack className="inout-group-bar" hAlign="between" vAlign="center" gap={2}>
        {landed ? (
          <TabList
            className="inout-group-tabs"
            aria-label="Grupos de tarefas"
            size="lg"
            value={requestedGroup ?? group}
            onChange={(value) => onSelectGroup(value as TaskCountGroup)}
          >
            {TASK_COUNT_GROUPS.map((key) => (
              <Tab
                key={key}
                value={key}
                label={GROUP_TITLES[key]}
                endContent={
                  <Text as="span" color="secondary" hasTabularNumbers>
                    {formatCount(counts[key])}
                  </Text>
                }
              />
            ))}
          </TabList>
        ) : (
          <Button variant="secondary" size="lg" label="Ver por grupo" onClick={onShowByGroup} />
        )}
        {filterButton}
      </HStack>
      {appliedFilters}
      <VisuallyHidden role="status">
        {isNavigating ? (landed ? "Carregando tarefas…" : "") : announcement || (hasFilter ? total : "")}
      </VisuallyHidden>
      {landed ? (
        <VStack gap={5} className="inout-group-body" aria-busy={isNavigating || undefined}>
          {body}
        </VStack>
      ) : (
        children
      )}
    </VStack>
  );
}
