// @vitest-environment happy-dom
// Screen tests for the eight states of a task row (plan stage 2, Estados.dc.html).
import { readFile } from "node:fs/promises";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement, useState, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { ToastViewport } from "@astryxdesign/core/Toast";
import type { TaskWithDetails, WorkspaceTask } from "@/data/types";
import { clearAllEditorDrafts } from "@/app/_components/workspace/taskEditorState";
import { TaskItem } from "@/app/_components/workspace/TaskItem";
import { client, task } from "./workspace-helpers";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const actions = vi.hoisted(() => ({
  listTaskEventsAction: vi.fn(async () => ({ ok: true, data: { events: [] } })),
  getTaskAction: vi.fn(async () => ({ ok: false, error: "not mocked", fieldErrors: {} })),
  setTaskStatusAction: vi.fn(),
  revertTaskStatusAction: vi.fn(),
}));
vi.mock("@/app/actions", () => actions);

const router = { refresh: vi.fn() };
vi.mock("next/navigation", () => ({ useRouter: () => router }));

let container: HTMLElement;
let root: Root;

beforeEach(() => {
  vi.clearAllMocks();
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  clearAllEditorDrafts();
});

async function renderTask(element: ReactElement) {
  await act(async () => root.render(createElement(ToastViewport, { isTopLayer: false }, element)));
}

function taskWith(override: Partial<TaskWithDetails> = {}): TaskWithDetails {
  return { ...task, ...override };
}

function taskItem(item: WorkspaceTask, options: { isExpanded?: boolean } = {}) {
  return createElement(TaskItem, {
    task: item,
    clientChannel: "meta_ads",
    today: "2026-12-09",
    isExpanded: options.isExpanded ?? false,
    onExpandedChange: vi.fn(),
    activityTypes: [],
    workstreams: [],
    clients: [client],
    depth: 0,
  });
}

function checkbox(): HTMLInputElement {
  const input = container.querySelector<HTMLInputElement>('input[type="checkbox"]');
  if (!input) throw new Error("checkbox not found");
  return input;
}

function row(): HTMLElement {
  const element = container.querySelector<HTMLElement>(".astryx-list-item");
  if (!element) throw new Error("task row not found");
  return element;
}

function textNode(text: string): HTMLElement | undefined {
  return [...container.querySelectorAll<HTMLElement>(".astryx-text")].find(
    (element) => element.textContent === text,
  );
}

function ExpandableTaskItem({ item }: { item: WorkspaceTask }) {
  const [isExpanded, setIsExpanded] = useState(false);
  return createElement(TaskItem, {
    task: item,
    clientChannel: "meta_ads",
    today: "2026-12-09",
    isExpanded,
    onExpandedChange: setIsExpanded,
    activityTypes: [],
    workstreams: [],
    clients: [client],
    depth: 0,
  });
}

describe("task row states", () => {
  it("captures the Editar button on click and returns focus to it when the editor closes (UX-08 opener wiring)", async () => {
    await renderTask(createElement(ExpandableTaskItem, { item: taskWith({ title: "Com editor inline" }) }));
    const opener = [...container.querySelectorAll<HTMLButtonElement>("button")].find(
      (button) => button.getAttribute("aria-label")?.startsWith("Editar tarefa") ?? false,
    );
    expect(opener).toBeDefined();
    // Click without focusing first: the editor must use the button captured on click, not activeElement.
    await act(async () => opener!.click());
    const firstField = [...container.querySelectorAll<HTMLElement>("button, input, textarea, select")].find(
      (el) => el !== opener && !(el as HTMLButtonElement).disabled && el.getAttribute("role") === "combobox",
    );
    expect(firstField).toBeDefined();
    expect(document.activeElement).toBe(firstField);

    const closeBtn = [...container.querySelectorAll<HTMLButtonElement>("button")].find(
      (button) => button.textContent?.trim() === "Fechar edição",
    );
    expect(closeBtn).toBeDefined();
    await act(async () => closeBtn!.click());
    expect(document.activeElement).toBe(opener);
  });

  it("shows the default row without state marks", async () => {
    await renderTask(
      taskItem(taskWith({ title: "Enviar relatório quinzenal", status: "todo", dueAt: new Date("2026-12-20T12:00:00.000Z") })),
    );
    expect(row().getAttribute("data-selected")).toBeNull();
    expect(row().getAttribute("style")).toBeNull();
    expect(checkbox().checked).toBe(false);
    expect(container.textContent).toContain("Normal · 20 de dez.");
    expect(container.querySelector('[data-color="error"]')).toBeNull();
    expect(container.textContent).not.toContain("do agente");
    expect(container.textContent).not.toContain("Não salvou");
  });

  it("paints hover and open from the theme, not from inline styles", async () => {
    const css = await readFile("src/themes/conteudo-martech/conteudo-martech.css", "utf8");
    expect(css).toContain(
      ".astryx-list-item:hover:where(:not(:disabled,[aria-disabled=\"true\"])) {\n    background-color: var(--color-background-muted);\n  }",
    );
    expect(css).toContain(
      '.astryx-list-item:is([data-selected="selected"]) {\n    background-color: var(--color-background-muted);\n  }',
    );

    await renderTask(taskItem(taskWith({ title: "Aberta para edição" }), { isExpanded: true }));
    expect(row().getAttribute("data-selected")).toBe("selected");
    expect(row().getAttribute("aria-current")).toBe("true");
    expect(row().getAttribute("style")).toBeNull();
  });

  it("rings the whole row on keyboard focus from the theme", async () => {
    const css = await readFile("src/themes/conteudo-martech/conteudo-martech.css", "utf8");
    expect(css).toContain(
      ".astryx-list-item:has(:focus-visible) {\n    outline-width: var(--focus-outline-width);\n    outline-style: var(--focus-outline-style);\n    outline-color: var(--focus-outline-color);\n    outline-offset: calc(-1 * var(--focus-outline-width));\n  }",
    );

    await renderTask(taskItem(taskWith({ title: "Foco no teclado" })));
    const input = checkbox();
    input.focus();
    expect(document.activeElement).toBe(input);
    expect(row().getAttribute("style")).toBeNull();
  });

  it("shows an overdue date in the error color token, keeping the Atrasada text", async () => {
    const css = await readFile("src/themes/conteudo-martech/conteudo-martech.css", "utf8");
    expect(css).toContain('.astryx-text[data-color="error"] {\n    color: var(--color-text-error);\n  }');

    await renderTask(
      taskItem(taskWith({ title: "Subir públicos de remarketing", status: "todo", dueAt: new Date("2026-12-01T12:00:00.000Z") })),
    );
    const due = textNode("Atrasada · 1 de dez.");
    expect(due).toBeDefined();
    expect(due!.getAttribute("data-color")).toBe("error");

    await renderTask(
      taskItem(taskWith({ title: "Tarefa concluída", status: "done", dueAt: new Date("2026-12-01T12:00:00.000Z") })),
    );
    expect(container.textContent).not.toContain("Atrasada");
    const doneDate = textNode("1 de dez.");
    expect(doneDate).toBeDefined();
    expect(doneDate!.getAttribute("data-color")).toBe("secondary");
  });

  it("adds the blue do agente badge only for agent-sourced tasks", async () => {
    await renderTask(taskItem(taskWith({ title: "Conferir campanhas paradas", source: "agent" })));
    const badge = [...container.querySelectorAll<HTMLElement>(".astryx-badge")].find(
      (element) => element.textContent?.trim() === "do agente",
    );
    expect(badge).toBeDefined();
    expect(badge!.getAttribute("data-variant")).toBe("purple");

    await renderTask(taskItem(taskWith({ title: "Tarefa manual", source: "manual" })));
    expect(container.textContent).not.toContain("do agente");
  });

  it("shows a busy checkbox while the advance is in flight (concluindo)", async () => {
    const pending = Promise.withResolvers<{ ok: true; data: null }>();
    actions.setTaskStatusAction.mockReturnValueOnce(pending.promise);
    const item = taskWith({ title: "Ajustar UTMs da página de orçamento", status: "awaiting_client" });
    await renderTask(taskItem(item));

    await act(async () => {
      checkbox().click();
    });
    expect(actions.setTaskStatusAction).toHaveBeenCalledWith(item.id, "done");
    const input = checkbox();
    expect(input.getAttribute("aria-busy")).toBe("true");
    expect(input.checked).toBe(true);
    expect(container.querySelector('[data-color="error"]')).toBeNull();

    await act(async () => {
      pending.resolve({ ok: true, data: null });
      await Promise.resolve();
    });
    expect(checkbox().getAttribute("aria-busy")).toBeNull();
  });

  it("marks a done task with a checked box and a struck-through title", async () => {
    await renderTask(taskItem(taskWith({ title: "Ajustar UTMs da página de orçamento", status: "done" })));
    const input = checkbox();
    expect(input.checked).toBe(true);
    expect(input.getAttribute("aria-disabled")).toBe("true");

    const coreCss = await readFile("node_modules/@astryxdesign/core/dist/astryx.css", "utf8");
    const strikeClasses = [...coreCss.matchAll(/\.([a-z0-9]+)[^{}]*\{text-decoration:line-through\}/g)].map(
      (match) => match[1]!,
    );
    expect(strikeClasses.length).toBeGreaterThan(0);
    const title = textNode("Ajustar UTMs da página de orçamento");
    expect(title).toBeDefined();
    expect(strikeClasses.some((name) => title!.classList.contains(name))).toBe(true);
  });

  it("never squeezes the child row actions: Editar and the children counter keep their full label (UX-06)", async () => {
    const child: WorkspaceTask = {
      ...task,
      id: "child-1",
      code: "IN-101",
      title: "Filha com título longo para apertar a linha",
      parentId: task.id,
      children: [],
    };
    await renderTask(
      createElement(TaskItem, {
        task: taskWith({ title: "Mãe da filha", children: [child] }),
        clientChannel: "meta_ads",
        today: "2026-12-09",
        isExpanded: false,
        onExpandedChange: vi.fn(),
        isChildrenExpanded: true,
        onChildrenExpandedChange: vi.fn(),
        activityTypes: [],
        workstreams: [],
        clients: [client],
        depth: 0,
      }),
    );

    const editChild = [...container.querySelectorAll<HTMLButtonElement>("button")].find(
      (button) => button.getAttribute("aria-label")?.startsWith("Editar subtarefa IN-101") ?? false,
    );
    expect(editChild).toBeDefined();
    expect(editChild!.textContent?.trim()).toBe("Editar");
    expect(editChild!.style.flexShrink).toBe("0");

    const toggleChildren = [...container.querySelectorAll<HTMLButtonElement>("button")].find(
      (button) => button.getAttribute("aria-label")?.startsWith("Ocultar filha de") ?? false,
    );
    expect(toggleChildren).toBeDefined();
    expect(toggleChildren!.getAttribute("aria-label")).toContain("(0 de 1)");
    expect(toggleChildren!.style.flexShrink).toBe("0");
  });

  it("shows Não salvou with Tentar de novo when the advance fails, and clears it on retry", async () => {
    actions.setTaskStatusAction.mockResolvedValueOnce({ ok: false, error: "Falha ao salvar", fieldErrors: {} });
    const item = taskWith({ title: "Atualizar KV da coleção de verão", status: "todo" });
    await renderTask(taskItem(item));

    await act(async () => {
      checkbox().click();
    });
    const failed = textNode("Não salvou");
    expect(failed).toBeDefined();
    expect(failed!.getAttribute("data-color")).toBe("error");
    const retry = [...container.querySelectorAll<HTMLButtonElement>("button")].find(
      (button) => button.textContent?.trim() === "Tentar de novo",
    );
    expect(retry).toBeDefined();

    actions.setTaskStatusAction.mockResolvedValueOnce({ ok: true, data: null });
    await act(async () => {
      retry!.click();
    });
    expect(actions.setTaskStatusAction).toHaveBeenLastCalledWith(item.id, "in_progress");
    expect(container.textContent).not.toContain("Não salvou");
  });
});
