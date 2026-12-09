"use client";

import { Button } from "@astryxdesign/core/Button";
import { EmptyState } from "@astryxdesign/core/EmptyState";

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
export function NoTasksState({ clientName: _clientName }: { clientName: string | null }) {
  // The draft destination stays wherever typing started, so this text never promises the page client:
  // it points at the bar, where the destination (or the empty selector to fill) is shown.
  void _clientName;
  return (
    <EmptyState
      title="Crie a primeira tarefa"
      description='Escreva o título na barra acima e confira o destino na barra antes de teclar Enter: se o seletor estiver vazio, escolha um cliente. A tarefa entra em "A fazer" do cliente mostrado na barra.'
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

/** "Alertas do Agente" view until the agent and the ads connection exist (PR 4). */
export function NoAgentAlertsState({ onBack }: { onBack: () => void }) {
  return (
    <EmptyState
      title="Nenhum alerta do agente ainda"
      description="Conecte Meta Ads no próximo passo: o agente passa a cruzar as tarefas em aberto com as campanhas no ar, e os alertas preventivos aparecem aqui."
      actions={<Button size="sm" variant="secondary" label="Voltar às tarefas" onClick={onBack} />}
    />
  );
}
