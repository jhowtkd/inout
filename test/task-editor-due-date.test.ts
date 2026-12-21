// @vitest-environment happy-dom
// Issue #108 in the task editor: "Salvar" never sends text that is not a date, nor the day that was there.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { InternationalizationProvider, type InternationalizationProviderProps } from "@astryxdesign/core/i18n";
import ptBR from "@astryxdesign/core/locales/pt-BR.generated.js";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/app/actions", () => ({
  updateTaskAction: vi.fn(async () => ({ ok: true as const, data: null })),
  deleteTaskAction: vi.fn(),
  createTaskAction: vi.fn(),
  listTaskEventsAction: () => new Promise(() => {}),
}));

import { updateTaskAction } from "@/app/actions";
import { TaskEditor } from "@/app/_components/workspace/TaskEditor";
import { clearAllEditorDrafts } from "@/app/_components/workspace/taskEditorState";
import type { TaskWithDetails } from "@/data/types";
import { pickDay } from "./due-date-helpers";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const updateMock = vi.mocked(updateTaskAction);

const task: TaskWithDetails = {
  id: "task-id",
  number: 105,
  code: "IN-105",
  clientId: "client-id",
  assigneeId: null,
  parentId: null,
  activityTypeId: null,
  workstreamId: null,
  title: "Tarefa fictícia",
  description: null,
  status: "todo",
  priority: "normal",
  source: "manual",
  dueAt: new Date("2027-01-05T12:00:00.000Z"),
  copyUrl: null,
  kvUrl: null,
  creativeUrl: null,
  landingPageUrl: null,
  position: 0,
  externalRef: null,
  externalSyncedAt: null,
  createdAt: new Date("2026-12-10T12:00:00.000Z"),
  updatedAt: new Date("2026-12-10T12:00:00.000Z"),
  client: { id: "client-id", name: "Cliente A", slug: "cliente-a", healthStatus: "ok" },
  activityType: null,
  workstream: null,
  children: [],
  derivedStatus: null,
  events: [],
};

describe("TaskEditor due date", () => {
  let host: HTMLElement;
  let root: Root;

  async function mount() {
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    const props: InternationalizationProviderProps = {
      locale: "pt-BR",
      messages: { "pt-BR": ptBR },
      children: createElement(TaskEditor, {
        today: "2026-12-18",
        task,
        activityTypes: [],
        workstreams: [],
        clients: [],
        depth: 0,
        onClose: () => {},
      }),
    };
    await act(async () => root.render(createElement(InternationalizationProvider, props)));
  }

  async function unmount() {
    await act(async () => root.unmount());
    host.remove();
  }

  beforeEach(async () => {
    clearAllEditorDrafts();
    updateMock.mockClear();
    await mount();
  });
  afterEach(unmount);

  const due = () => host.querySelector<HTMLInputElement>('input[placeholder="Sem prazo"]')!;

  async function typeDue(text: string) {
    await act(async () => due().focus());
    await act(async () => {
      Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!.call(due(), text);
      due().dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => due().blur());
  }

  async function save() {
    const button = [...host.querySelectorAll("button")].find((element) => element.textContent === "Salvar")!;
    await act(async () => button.click());
  }

  it("shows the saved day with its year", () => {
    expect(due().value).toBe("05/01/2027");
  });

  it("blocks the save until the date is corrected", async () => {
    await typeDue("31/02/2027");
    expect(due().value).toBe("31/02/2027");
    expect(host.textContent).toContain("“31/02/2027” não é uma data válida");
    await save();
    expect(updateMock).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(due());

    await typeDue("28/02/2027");
    expect(host.textContent).not.toContain("não é uma data válida");
    await save();
    expect(updateMock.mock.calls).toEqual([["task-id", { dueAt: "2027-02-28T12:00:00.000Z" }]]);
  });

  it.each([
    ["28/02/27", "2027-02-28"],
    ["24/12/2027", "2027-12-24"],
    ["5 DE MAIO DE 2027", "2027-05-05"],
    ["31/12/99", "1999-12-31"],
  ])("sends the day when the text is corrected to %s", async (text, day) => {
    await typeDue("31/02/2027");
    await typeDue(text);
    await save();
    expect(updateMock.mock.calls).toEqual([["task-id", { dueAt: `${day}T12:00:00.000Z` }]]);
  });

  it.each(["31/02/2027", "05/13/2027", "abc"])("sends the calendar pick that replaces %s", async (text) => {
    await typeDue(text);
    const picked = await pickDay(host, 15);
    await save();
    expect(updateMock.mock.calls).toEqual([["task-id", { dueAt: `${picked}T12:00:00.000Z` }]]);
  });

  it.each(["05/13/2027", "2027/02/31", "20/12/"])("does not guess a day out of %s", async (text) => {
    await typeDue(text);
    expect(due().value).toBe(text);
    expect(host.textContent).toContain(`“${text}” não é uma data válida`);
    await save();
    expect(updateMock).not.toHaveBeenCalled();
  });

  it.each([
    ["13/05/2027", "05/13/2027"],
    ["03/03/2027", "2027/02/31"],
    ["31/02/2027", "20/13/2027x"],
  ])("%s changed to %s is not saved", async (before, text) => {
    await typeDue(before);
    await typeDue(text);
    expect(due().value).toBe(text);
    expect(host.textContent).toContain(`“${text}” não é uma data válida`);
    await save();
    expect(updateMock).not.toHaveBeenCalled();
  });

  it("the saved day with its year half erased is not saved as another day", async () => {
    await typeDue("05/01/");
    expect(due().value).toBe("05/01/");
    await save();
    expect(updateMock).not.toHaveBeenCalled();
  });

  it("keeps blocking after the editor is mounted again, until the field is emptied", async () => {
    await typeDue("31/02/2027");
    await unmount();
    await mount();
    expect(due().value).toBe("31/02/2027");
    expect(host.textContent).toContain("“31/02/2027” não é uma data válida");
    await save();
    expect(updateMock).not.toHaveBeenCalled();

    await typeDue("");
    expect(host.textContent).not.toContain("não é uma data válida");
    await save();
    expect(updateMock.mock.calls).toEqual([["task-id", { dueAt: null }]]);
  });
});
