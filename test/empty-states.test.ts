import { describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NoTasksState } from "@/app/_components/workspace/EmptyStates";

vi.mock("next/cache", () => ({ refresh: vi.fn() }));

describe("NoTasksState", () => {
  it("shows the fixed guidance without a client name", () => {
    const html = renderToStaticMarkup(createElement(NoTasksState));
    expect(html).toContain("Escreva o título e tecle Enter para criar a tarefa em &quot;Não iniciado&quot;.");
    expect(html).toContain("Se a barra mostrar o campo Cliente, confira a escolha ou preencha o campo se estiver vazio.");
    expect(html).toContain("Sem esse campo, vale o cliente da página.");
  });
});
