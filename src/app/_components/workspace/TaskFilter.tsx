"use client";

import { useEffect, useRef, useState, type ComponentProps, type RefObject } from "react";
import { Button } from "@astryxdesign/core/Button";
import { Heading } from "@astryxdesign/core/Heading";
import { Icon } from "@astryxdesign/core/Icon";
import { HStack, VStack } from "@astryxdesign/core/Layout";
import { Popover } from "@astryxdesign/core/Popover";
import { Selector } from "@astryxdesign/core/Selector";
import { Switch } from "@astryxdesign/core/Switch";
import { Text } from "@astryxdesign/core/Text";
import { TextInput } from "@astryxdesign/core/TextInput";
import type { WorkspaceFilter } from "@/app/workspace-filter";
import { LATE_BANDS, type ClientSummary, type LateBand, type Workstream } from "@/data/types";
import { STATUS_LABELS, STATUS_OPTIONS, isTaskStatus } from "./labels";
import { STALLED_TITLE } from "./todayCopy";
import { useIsPhone } from "./useViewport";

const ALL_OPTION = "all";

const LATE_LABELS: Record<LateBand, string> = {
  ate7: "Até 7 dias",
  "8a30": "De 8 a 30 dias",
  mais30: "Mais de 30 dias",
  paradas: STALLED_TITLE,
};

type Patch = Partial<WorkspaceFilter>;

interface FilterProps {
  clients: readonly ClientSummary[];
  /** The fronts on offer: the active ones, of every client. */
  workstreams: readonly Workstream[];
  /** The filter last asked for, so a choice shows at once and not when its list comes. */
  filter: WorkspaceFilter;
  onChange: (patch: Patch) => void;
  onClear: () => void;
  /** "Filtrar" itself, which takes the focus when what had it is gone. */
  buttonRef: RefObject<HTMLButtonElement | null>;
}

/** The list by stage is what shows the completed tasks, so asking for them opens it too. */
const isByStage = (filter: WorkspaceFilter) => Boolean(filter.byStage) || filter.status === "done";

/** Fronts can share a name across clients, so the client goes along, unless it is the one already picked. */
function frontLabel(front: Workstream, clients: readonly ClientSummary[], picked?: ClientSummary): string {
  const owner = clients.find((client) => client.id === front.clientId);
  return owner && owner !== picked ? `${front.name} · ${owner.name}` : front.name;
}

/**
 * "Filtrar" (#172): every filter of Tarefas behind one button, over the list on the computer and in a sheet on the
 * phone. Each choice applies at once, so the list, the tabs and their counts follow while it is open.
 */
export function TaskFilter({
  clients,
  workstreams,
  filter,
  onChange,
  onClear,
  buttonRef,
  searchText,
  onSearchChange,
  total,
  isCovered = false,
}: FilterProps & {
  searchText: string;
  onSearchChange: (text: string) => void;
  /** How many tasks the filters leave, in words. */
  total: string;
  /** A task is open in the place of the list. */
  isCovered?: boolean;
}) {
  const isPhone = useIsPhone();
  const [isOpen, setIsOpen] = useState(false);
  // The browser's Forward opens a task with this still open. Hidden with the list, it would hold the focus and Escape,
  // so it leaves at once (a new key) instead of sliding away.
  const [timesCovered, setTimesCovered] = useState(0);
  if (isCovered && isOpen) {
    setIsOpen(false);
    setTimesCovered((times) => times + 1);
  }
  const size = isPhone ? "lg" : "md";
  const byStage = isByStage(filter);
  const client = clients.find((candidate) => candidate.slug === filter.clientSlug);
  const front = workstreams.find((candidate) => candidate.id === filter.workstreamId);
  const optionsOf = (owner: ClientSummary) =>
    workstreams
      .filter((candidate) => candidate.clientId === owner.id)
      .map((candidate) => ({ value: candidate.id, label: frontLabel(candidate, clients, client) }));
  const frontOptions: ComponentProps<typeof Selector>["options"] = client
    ? optionsOf(client)
    : clients
        .map((owner) => ({ type: "section" as const, title: owner.name, options: optionsOf(owner) }))
        .filter((section) => section.options.length > 0);

  const pickClient = (value: string) => {
    const next = clients.find((candidate) => candidate.slug === value);
    // A front belongs to one client: another client drops it.
    onChange({ clientSlug: next?.slug ?? null, ...(next && front?.clientId !== next.id ? { workstreamId: null } : {}) });
  };
  const pickLate = (value: string) => {
    const late = LATE_BANDS.find((band) => band === value);
    // Nothing ahead or without a deadline is late: those tabs keep their queues, and the list opens on the first group that has a task.
    const leavesTab = late && (filter.group === "upcoming" || filter.group === "undated");
    onChange({ late, ...(leavesTab ? { group: undefined } : {}) });
  };

  const content = (
    <VStack gap={4}>
      {isPhone ? (
        <HStack hAlign="between" vAlign="center" gap={2}>
          <Heading level={2}>Filtrar</Heading>
          <Button
            size="lg"
            variant="ghost"
            isIconOnly
            label="Fechar"
            icon={<Icon icon="close" color="inherit" />}
            onClick={() => setIsOpen(false)}
          />
        </HStack>
      ) : null}
      <Selector
        label="Cliente"
        size={size}
        width="100%"
        options={[
          { value: ALL_OPTION, label: "Todos os clientes" },
          ...clients.map((candidate) => ({ value: candidate.slug, label: candidate.name })),
        ]}
        value={client?.slug ?? ALL_OPTION}
        onChange={pickClient}
      />
      {frontOptions.length > 0 ? (
        <Selector
          label="Frente"
          size={size}
          width="100%"
          options={[{ value: ALL_OPTION, label: "Todas as frentes" }, ...frontOptions]}
          value={front?.id ?? ALL_OPTION}
          onChange={(value) => onChange({ workstreamId: value === ALL_OPTION ? null : value })}
        />
      ) : null}
      <Selector
        label="Etapa"
        size={size}
        width="100%"
        options={[{ value: ALL_OPTION, label: "Todas as etapas" }, ...STATUS_OPTIONS]}
        value={filter.status ?? ALL_OPTION}
        onChange={(value) =>
          onChange({ status: isTaskStatus(value) ? value : null, ...(value === "done" ? { late: undefined } : {}) })
        }
      />
      <Selector
        label="Atraso"
        size={size}
        width="100%"
        isDisabled={byStage}
        description={byStage ? "Disponível na lista por grupo." : undefined}
        options={[
          { value: ALL_OPTION, label: "Qualquer prazo" },
          ...LATE_BANDS.map((band) => ({ value: band, label: LATE_LABELS[band] })),
        ]}
        value={filter.late ?? ALL_OPTION}
        onChange={pickLate}
      />
      <TextInput
        label="Buscar tarefa"
        type="search"
        size={size}
        startIcon="search"
        placeholder="Buscar tarefa..."
        hasClear
        width="100%"
        value={searchText}
        onChange={onSearchChange}
      />
      <Switch
        label="Ver por etapa"
        description="Mostra as tarefas de toda a equipe, com as concluídas."
        labelPosition="start"
        labelSpacing="spread"
        value={byStage}
        // The groups have no completed task to show.
        onChange={(on) =>
          onChange(on ? { byStage: true, late: undefined } : { byStage: undefined, ...(filter.status === "done" ? { status: null } : {}) })
        }
      />
      <HStack hAlign="between" vAlign="center" gap={2} wrap="wrap">
        {/* Under the sheet the page is inert, and with it the region that says this there. */}
        <Text color="secondary" role={isPhone ? "status" : undefined}>
          {total}
        </Text>
        <Button size={size} variant="ghost" label="Limpar filtros" onClick={onClear} />
      </HStack>
      {isPhone ? <Button size="lg" variant="primary" width="100%" label="Ver tarefas" onClick={() => setIsOpen(false)} /> : null}
    </VStack>
  );

  return (
    <Popover
      key={timesCovered}
      isOpen={isOpen}
      onOpenChange={setIsOpen}
      label="Filtrar tarefas"
      presentation={isPhone ? "bottom-sheet" : "popover"}
      alignment="end"
      width="20rem"
      padding={4}
      hasCloseButton={!isPhone}
      closeButtonLabel="Fechar"
      content={content}
    >
      <Button
        ref={buttonRef}
        variant="ghost"
        size="lg"
        label="Filtrar"
        isIconOnly={isPhone}
        icon={<Icon icon="funnel" color="inherit" />}
      />
    </Popover>
  );
}

/** The filters in use, in one line under the tabs: pressing one takes it off. */
export function AppliedFilters({ clients, workstreams, filter, onChange, onClear, buttonRef }: FilterProps) {
  const isPhone = useIsPhone();
  const size = isPhone ? "lg" : "sm";
  const client = clients.find((candidate) => candidate.slug === filter.clientSlug);
  const front = workstreams.find((candidate) => candidate.id === filter.workstreamId);
  const applied: { name: string; patch: Patch }[] = [
    ...(client ? [{ name: `Cliente: ${client.name}`, patch: { clientSlug: null } }] : []),
    ...(filter.workstreamId
      ? [{ name: `Frente: ${front ? frontLabel(front, clients, client) : "arquivada"}`, patch: { workstreamId: null } }]
      : []),
    ...(filter.status ? [{ name: `Etapa: ${STATUS_LABELS[filter.status]}`, patch: { status: null } }] : []),
    ...(filter.late ? [{ name: `Atraso: ${LATE_LABELS[filter.late]}`, patch: { late: undefined } }] : []),
    ...(filter.search ? [{ name: `Busca: ${filter.search}`, patch: { search: "" } }] : []),
  ];

  // The one pressed goes away, so the focus moves to the one that took its place, or to "Filtrar" after the last.
  const lineRef = useRef<HTMLDivElement | null>(null);
  const removedAt = useRef<number | null>(null);
  useEffect(() => {
    if (removedAt.current === null) return;
    const left = [...(lineRef.current?.querySelectorAll<HTMLElement>(".inout-filter-chip") ?? [])];
    (left[removedAt.current] ?? left.at(-1) ?? buttonRef.current)?.focus();
    removedAt.current = null;
  }, [applied.length, buttonRef]);

  if (applied.length === 0) return null;
  return (
    <HStack ref={lineRef} role="group" aria-label="Filtros aplicados" gap={2} vAlign="center" wrap="wrap">
      {applied.map(({ name, patch }, index) => (
        <Button
          key={name}
          className="inout-filter-chip"
          size={size}
          variant="secondary"
          label={`Remover filtro: ${name}`}
          endContent={<Icon icon="close" size="sm" color="inherit" />}
          onClick={() => {
            removedAt.current = index;
            onChange(patch);
          }}
        >
          {name}
        </Button>
      ))}
      <Button size={size} variant="ghost" label="Limpar filtros" onClick={onClear} />
    </HStack>
  );
}
