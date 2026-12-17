"use client";

import { Button } from "@astryxdesign/core/Button";
import { EmptyState } from "@astryxdesign/core/EmptyState";
import type { AgentRun } from "@/data/types";
import { timeAgo } from "./labels";
import { quietState } from "./quietState";

/** No client yet: the first step of the product. */
export function NoClientsState({ onCreateClient }: { onCreateClient: () => void }) {
  return (
    <EmptyState
      title="Cadastre o primeiro cliente"
      description="Cada cliente é um espaço com as próprias tarefas. Depois do cadastro, crie a primeira tarefa na barra acima da lista."
      actions={<Button variant="primary" label="Cadastrar cliente" onClick={onCreateClient} />}
    />
  );
}

/** Clients exist but no task yet (in the whole workspace or in the selected client). */
export function NoTasksState() {
  return (
    <EmptyState
      title="Crie a primeira tarefa"
      description='Escreva o título e tecle Enter para criar a tarefa em "Não iniciado". Se a barra mostrar o campo Cliente, confira a escolha ou preencha o campo se estiver vazio. Sem esse campo, vale o cliente da página.'
    />
  );
}

/** Filters match nothing (prototype wording). */
export function NoResultsState({ onClear }: { onClear: () => void }) {
  return (
    <EmptyState
      title="Nenhuma tarefa encontrada"
      description="Ajuste o filtro ou crie uma nova tarefa acima."
      actions={<Button size="sm" variant="secondary" label="Limpar filtros" onClick={onClear} />}
    />
  );
}

/** "Alertas do Agente" view without alerts: the quiet story matching the latest round. */
export function AgentAlertsEmptyState({ lastRun, onBack }: { lastRun: AgentRun | null; onBack: () => void }) {
  const back = <Button size="sm" variant="secondary" label="Voltar às tarefas" onClick={onBack} />;
  switch (quietState(lastRun, new Date())) {
    case "never":
      return (
        <EmptyState
          title="O agente ainda não rodou"
          description="A primeira rodada acontece em dia útil às 8h30. Quando ela terminar, os avisos preventivos aparecem aqui."
          actions={back}
        />
      );
    case "running":
      return (
        <EmptyState
          title="Rodada em andamento"
          description="A coleta está rodando agora e ainda não há avisos abertos. Os números podem estar desatualizados até ela terminar."
          actions={back}
        />
      );
    case "failed":
      return (
        <EmptyState
          title="Falha na coleta"
          description="A última rodada falhou e os dados podem estar desatualizados. Confira se o worker está no ar e avise o responsável."
          actions={back}
        />
      );
    case "stale":
      return (
        <EmptyState
          title="Rodada atrasada"
          description="A última rodada bem-sucedida não cobriu o horário de hoje, então os dados podem estar desatualizados."
          actions={back}
        />
      );
    case "ok": {
      const when = lastRun!.finishedAt ?? lastRun!.startedAt;
      return (
        <EmptyState
          title="Tudo dentro do planejado"
          description={`Última rodada ${timeAgo(when, new Date())}, sem avisos. Quando o ritmo sair do plano, o aviso aparece aqui.`}
          actions={back}
        />
      );
    }
  }
}
