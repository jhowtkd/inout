"use client";

import { Button } from "@astryxdesign/core/Button";
import { EmptyState } from "@astryxdesign/core/EmptyState";
import { COLLECTION_FAILED_DESCRIPTION, COLLECTION_FAILED_TITLE } from "./labels";
import { quietState, type AgentRunRead } from "./quietState";

/** No client yet: the first step of the product. */
export function NoClientsState({ onCreateClient }: { onCreateClient: () => void }) {
  return (
    <EmptyState
      title="Cadastre o primeiro cliente"
      description='Cada cliente é um espaço com as próprias tarefas. Depois do cadastro, crie a primeira em "Nova tarefa".'
      actions={<Button variant="primary" label="Cadastrar cliente" onClick={onCreateClient} />}
    />
  );
}

/** Every client is archived: they come back, or a new one is made, in Clientes. */
export function NoActiveClientState({ onOpenClients }: { onOpenClients: () => void }) {
  return (
    <EmptyState
      headingLevel={2}
      title="Nenhum cliente ativo"
      description="Todos estão arquivados, e cada tarefa precisa de um cliente. Reative um ou cadastre outro em Clientes."
      actions={<Button variant="primary" size="lg" label="Ver clientes" onClick={onOpenClients} />}
    />
  );
}

/** Clients exist but no task yet (in the whole workspace or in the selected client). */
export function NoTasksState() {
  return (
    <EmptyState
      title="Crie a primeira tarefa"
      description='Em "Nova tarefa", escreva o título e tecle Enter para criar a tarefa em "Não iniciado". Se aparecer o campo Cliente, confira a escolha ou preencha o campo se estiver vazio. Sem esse campo, vale o cliente da página.'
    />
  );
}

/** Filters match nothing (prototype wording). */
export function NoResultsState({ onClear }: { onClear: () => void }) {
  return (
    <EmptyState
      headingLevel={2}
      title="Nenhuma tarefa encontrada"
      description="Ajuste o filtro ou crie uma nova tarefa acima."
      actions={<Button size="sm" variant="secondary" label="Limpar filtros" onClick={onClear} />}
    />
  );
}

/** "Alertas do Agente" view without alerts: the quiet story matching the latest round. */
export function AgentAlertsEmptyState({
  lastRun,
  readAt = new Date(),
  onBack,
}: {
  lastRun: AgentRunRead;
  /** When `lastRun` was read, which is what lateness is judged against. */
  readAt?: Date;
  onBack: () => void;
}) {
  const back = <Button size="lg" variant="secondary" label="Voltar às tarefas" onClick={onBack} />;
  switch (quietState(lastRun, readAt)) {
    case "unknown":
      return (
        <EmptyState
          headingLevel={2}
          title="Nenhum alerta aberto"
          description="Não foi possível carregar a última verificação, então não dá para dizer se os dados são de hoje."
          actions={back}
        />
      );
    case "never":
      return (
        <EmptyState
          headingLevel={2}
          title="O agente ainda não rodou"
          description="A primeira rodada acontece em dia útil às 8h30. Quando ela terminar, os avisos preventivos aparecem aqui."
          actions={back}
        />
      );
    case "running":
      return (
        <EmptyState
          headingLevel={2}
          title="Rodada em andamento"
          description="A coleta está rodando agora e ainda não há avisos abertos. Os números podem estar desatualizados até ela terminar."
          actions={back}
        />
      );
    case "failed":
      return (
        <EmptyState
          headingLevel={2}
          title={COLLECTION_FAILED_TITLE}
          description={COLLECTION_FAILED_DESCRIPTION}
          actions={back}
        />
      );
    case "stale":
      return (
        <EmptyState
          headingLevel={2}
          title="Rodada atrasada"
          description="A última rodada bem-sucedida não cobriu o horário de hoje, então os dados podem estar desatualizados."
          actions={back}
        />
      );
    case "ok":
      return (
        <EmptyState
          headingLevel={2}
          title="Nada em aberto por aqui"
          description="Você concluiu tudo desta lista. O agente segue conferindo as contas."
          actions={back}
        />
      );
  }
}
