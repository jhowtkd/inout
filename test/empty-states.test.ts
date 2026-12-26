import { describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  AgentAlertsEmptyState,
  NoClientsState,
  NoResultsState,
  NoTasksState,
} from "@/app/_components/workspace/EmptyStates";
import type { AgentRun } from "@/data/types";

vi.mock("next/cache", () => ({ refresh: vi.fn() }));

function run(overrides: Partial<AgentRun> = {}): AgentRun {
  const now = new Date();
  return {
    id: "rodada-1",
    agent: "meta_ads",
    startedAt: now,
    finishedAt: now,
    status: "ok",
    trigger: "scheduled",
    accountsRead: 1,
    alertsOpened: 0,
    error: null,
    ...overrides,
  };
}

describe("EmptyStates (Estados.dc.html)", () => {
  it("shows the fixed guidance without a client name", () => {
    const html = renderToStaticMarkup(createElement(NoTasksState));
    expect(html).toContain("Em &quot;Nova tarefa&quot;, escreva o título e tecle Enter para criar a tarefa em &quot;Não iniciado&quot;.");
    expect(html).toContain("Se aparecer o campo Cliente, confira a escolha ou preencha o campo se estiver vazio.");
    expect(html).toContain("Sem esse campo, vale o cliente da página.");
  });

  it("shows Cadastre o primeiro cliente with the primary action", () => {
    const html = renderToStaticMarkup(createElement(NoClientsState, { onCreateClient: () => undefined }));
    expect(html).toContain("Cadastre o primeiro cliente");
    expect(html).toContain(
      "Cada cliente é um espaço com as próprias tarefas. Depois do cadastro, crie a primeira em &quot;Nova tarefa&quot;.",
    );
    expect(html).toContain("Cadastrar cliente");
  });

  it("shows Nenhuma tarefa encontrada with Limpar filtros", () => {
    const html = renderToStaticMarkup(createElement(NoResultsState, { onClear: () => undefined }));
    // Right under the h1 of the page.
    expect(html).toMatch(/<h2[^>]*>Nenhuma tarefa encontrada/);
    expect(html).toContain("Ajuste o filtro ou crie uma nova tarefa acima.");
    expect(html).toContain("Limpar filtros");
  });

  it("tells the quiet story matching the latest agent round", () => {
    const never = renderToStaticMarkup(
      createElement(AgentAlertsEmptyState, { lastRun: null, onBack: () => undefined }),
    );
    expect(never).toContain("O agente ainda não rodou");
    expect(never).toContain(
      "A primeira rodada acontece em dia útil às 8h30. Quando ela terminar, os avisos preventivos aparecem aqui.",
    );
    expect(never).toContain("Voltar às tarefas");

    const running = renderToStaticMarkup(
      createElement(AgentAlertsEmptyState, {
        lastRun: run({ status: "running", finishedAt: null }),
        onBack: () => undefined,
      }),
    );
    expect(running).toContain("Rodada em andamento");

    const failed = renderToStaticMarkup(
      createElement(AgentAlertsEmptyState, { lastRun: run({ status: "failed" }), onBack: () => undefined }),
    );
    expect(failed).toContain("Falha na coleta");
    expect(failed).toContain(
      "A última rodada falhou e os dados podem estar desatualizados. Confira se o worker está no ar e avise o responsável.",
    );

    const stale = renderToStaticMarkup(
      createElement(AgentAlertsEmptyState, {
        lastRun: run({ startedAt: new Date("2020-01-01T12:00:00Z") }),
        onBack: () => undefined,
      }),
    );
    expect(stale).toContain("Rodada atrasada");

    const ok = renderToStaticMarkup(
      createElement(AgentAlertsEmptyState, { lastRun: run(), onBack: () => undefined }),
    );
    expect(ok).toContain("Nada em aberto por aqui");
    expect(ok).toContain("Você concluiu tudo desta lista. O agente segue conferindo as contas.");
  });
});
