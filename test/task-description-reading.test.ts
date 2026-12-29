// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";

const router = { refresh: vi.fn() };
vi.mock("next/navigation", () => ({ useRouter: () => router }));

const update = vi.hoisted(() => vi.fn());
vi.mock("@/app/actions", () => ({
  updateTaskAction: update,
  deleteTaskAction: () => new Promise(() => {}),
  createTaskAction: () => new Promise(() => {}),
  listTaskEventsAction: () => new Promise(() => {}),
}));

import { TaskEditor } from "@/app/_components/workspace/TaskEditor";
import type { TaskWithDetails } from "@/data/types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// Fictional long description: real line breaks between paragraphs and one unbroken long word.
const DESCRIPTION = [
  "Primeiro parágrafo fictício com texto suficiente para ocupar várias linhas em uma tela estreita qualquer.",
  "Segundo parágrafo com uma palavra comprida: desenvolvimentoextraordinariamentecomprido.partefinal",
  "Terceiro parágrafo, ainda fictício, para a leitura ampliada mostrar o texto inteiro sem cortar nada.",
].join("\n\n");

function task(description: string | null): TaskWithDetails {
  return {
    id: "task-id",
    number: 101,
    code: "IN-101",
    clientId: "client-id",
    assigneeId: null,
    parentId: null,
    activityTypeId: null,
    workstreamId: null,
    title: "Título da tarefa",
    description,
    status: "todo",
    priority: "normal",
    source: "manual",
    dueAt: null,
    copyUrl: null,
    kvUrl: null,
    creativeUrl: null,
    landingPageUrl: null,
    position: 0,
    externalRef: null,
    externalSyncedAt: null,
    createdAt: new Date("2027-01-10T12:00:00.000Z"),
    updatedAt: new Date("2027-01-10T12:00:00.000Z"),
    client: { id: "client-id", name: "Loja Vento Sul", slug: "loja-vento-sul", healthStatus: "ok" },
    activityType: null,
    workstream: null,
    children: [],
    derivedStatus: null,
    events: [],
  };
}

async function renderEditor(description: string | null) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(
      createElement(TaskEditor, {
        today: "2026-12-18",
        task: task(description),
        activityTypes: [],
        workstreams: [],
        clients: [],
        depth: 0,
        onClose: () => {},
      }),
    );
  });
  return { container, root };
}

function buttonByLabel(label: string): HTMLButtonElement | undefined {
  return [...document.querySelectorAll("button")].find((button) => button.textContent?.trim() === label);
}

describe("leitura ampliada da descrição (UX-25)", () => {
  it.each([390, 1440])("abre a descrição inteira sem gravar ao fechar em %i px", async (width) => {
    const { happyDOM } = window as unknown as { happyDOM: { setViewport(size: { width: number; height: number }): void } };
    happyDOM.setViewport({ width, height: 844 });
    const { container, root } = await renderEditor(DESCRIPTION);
    try {
      expect(container.querySelector("textarea")?.value).toBe(DESCRIPTION);
      const open = buttonByLabel("Ampliar leitura");
      if (!open) throw new Error("botão Ampliar leitura não encontrado");
      await act(async () => {
        open.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
      });

      // The whole description as readable text (not only inside the textarea), keeping its real breaks.
      const reading = [...document.querySelectorAll<HTMLElement>("p, span, div")].find(
        (element) => element.children.length === 0 && element.textContent === DESCRIPTION,
      );
      if (!reading) throw new Error("leitura ampliada não exibiu a descrição inteira");
      expect(reading.style.whiteSpace).toBe("pre-wrap");
      expect(reading.style.overflowWrap).toBe("anywhere");

      const textarea = container.querySelector("textarea");
      if (!textarea) throw new Error("textarea da descrição não encontrada");
      expect(textarea.value).toBe(DESCRIPTION);

      const close = buttonByLabel("Fechar");
      if (!close) throw new Error("botão Fechar da leitura ampliada não encontrado");
      await act(async () => {
        close.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
      });

      expect(container.querySelector("textarea")?.value).toBe(DESCRIPTION);
      // The dialog may stay mounted while closing; what matters is that it is no longer open.
      expect(document.querySelector("dialog")?.open ?? false).toBe(false);
    } finally {
      await act(async () => root.unmount());
      container.remove();
      happyDOM.setViewport({ width: 1024, height: 768 });
    }
    expect(update).not.toHaveBeenCalled();
  });

  it("exibe código com \\n literal e barras invertidas sem converter nem alterar", async () => {
    // Intentional technical text: a literal \n inside code and a Windows-style path, both fictional.
    const literal = 'Rode: const pausa = "a\\nb";\nAbra C:\\pasta\\arquivo.txt quando o passo 2 terminar.';
    const { container, root } = await renderEditor(literal);
    try {
      const open = buttonByLabel("Ampliar leitura");
      if (!open) throw new Error("botão Ampliar leitura não encontrado");
      await act(async () => {
        open.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
      });

      const reading = [...document.querySelectorAll("p, span, div")].find(
        (element) => element.children.length === 0 && element.textContent === literal,
      );
      if (!reading) throw new Error("leitura ampliada não exibiu o texto literal intacto");
      // The node must live inside the opened dialog and carry the literal text untouched.
      expect(reading.closest("dialog")).not.toBeNull();
      expect(reading.textContent).toBe(literal);

      const close = buttonByLabel("Fechar");
      if (!close) throw new Error("botão Fechar da leitura ampliada não encontrado");
      await act(async () => {
        close.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
      });
      expect(document.querySelector("dialog")?.open ?? false).toBe(false);
      expect(container.querySelector("textarea")?.value).toBe(literal);
    } finally {
      await act(async () => root.unmount());
      container.remove();
    }
  });

  it("não oferece leitura ampliada quando a descrição está vazia", async () => {
    const { container, root } = await renderEditor(null);
    try {
      expect(buttonByLabel("Ampliar leitura")).toBeUndefined();
    } finally {
      await act(async () => root.unmount());
      container.remove();
    }
  });
});
