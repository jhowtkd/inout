// @vitest-environment happy-dom
// One quick create draft per client (issue #107), checked through the real Workspace: what the bar shows is
// what the create action receives.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { InternationalizationProvider, type InternationalizationProviderProps } from "@astryxdesign/core/i18n";
import ptBR from "@astryxdesign/core/locales/pt-BR.generated.js";

const showToast = vi.hoisted(() => vi.fn<(options: { body: unknown }) => () => void>(() => () => undefined));

vi.mock("next/cache", () => ({ refresh: vi.fn() }));
vi.mock("@astryxdesign/core/Toast", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@astryxdesign/core/Toast")>()),
  useToast: () => showToast,
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn(), refresh: vi.fn() }) }));
vi.mock("@/app/assistant-actions", () => ({ quotaAction: vi.fn(), newChatAction: vi.fn() }));
vi.mock("@/app/actions", () => ({
  createTaskAction: vi.fn(async () => ({ ok: true as const, data: null })),
  listAgentAlertsAction: vi.fn(async () => ({ ok: true as const, data: [] })),
  listDeadlineWarningsAction: vi.fn(async () => ({ ok: true as const, data: { warnings: [], total: 0, hasMore: false } })),
}));

import { createTaskAction } from "@/app/actions";
import { Workspace } from "@/app/_components/workspace/Workspace";
import type { AuthUser } from "@/auth/users";
import { pickDay } from "./due-date-helpers";
import type { ClientSummary, CompanionSummary, Workstream } from "@/data/types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const createMock = vi.mocked(createTaskAction);

const NOT_A_DATE = "não é uma data válida";

const toasts = () => showToast.mock.calls.map(([options]) => String(options.body));

const ok = { ok: true, data: null };
const refused = (fieldErrors: Record<string, string>) => ({ ok: false, error: "x", fieldErrors });

const user: AuthUser = {
  id: "user-ficticio",
  email: "equipe@agencia.example.test",
  name: "Equipe Fictícia",
  avatarUrl: null,
  role: "member",
};

function client(id: string, name: string, slug: string): ClientSummary {
  return {
    id,
    name,
    slug,
    channel: "other",
    healthStatus: "ok",
    slaTargetMinutes: null,
    archivedAt: null,
    createdAt: new Date("2026-12-10T12:00:00.000Z"),
    updatedAt: new Date("2026-12-10T12:00:00.000Z"),
    openTaskCount: 0,
    totalTaskCount: 0,
    connectedAdAccountCount: 0,
  };
}

const A = client("cliente-a-id", "Cliente A", "cliente-a");
const B = client("cliente-b-id", "Cliente B", "cliente-b");
const C = client("cliente-c-id", "Cliente C", "cliente-c");

const frontA: Workstream = {
  id: "frente-a-id",
  clientId: A.id,
  name: "Frente A",
  position: 0,
  archivedAt: null,
  createdAt: new Date("2026-12-10T12:00:00.000Z"),
  updatedAt: new Date("2026-12-10T12:00:00.000Z"),
};

const summary: CompanionSummary = { openTaskCount: 0, warnings: [], warningCount: 0 };

// Each case types and switches pages through the whole workspace: slow when the suite runs in parallel.
describe("quick create draft per client", { timeout: 20_000 }, () => {
  let host: HTMLElement;
  let root: Root;

  beforeEach(() => {
    window.localStorage.clear();
    window.matchMedia = ((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      addListener: () => undefined,
      removeListener: () => undefined,
      dispatchEvent: () => false,
    })) as typeof window.matchMedia;
    showToast.mockClear();
    createMock.mockReset();
    createMock.mockResolvedValue({ ok: true, data: null } as never);
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
  });

  /** "Nova tarefa" on top opens the form, and creating closes it; each case looks at the form as it is reopened. */
  async function openForm() {
    if (host.querySelector('input[placeholder="Nova tarefa"]')) return;
    const button = [...host.querySelectorAll("button")].find((item) => item.textContent?.trim() === "Nova tarefa")!;
    await act(async () => button.click());
  }

  async function closeForm() {
    await act(async () => host.querySelector<HTMLElement>('dialog button[aria-label="Fechar"]')!.click());
  }

  /** The page for a client's address, or "Minhas Tarefas" when there is none. */
  async function open(
    page: ClientSummary | null,
    clients: ClientSummary[] = [A, B, C],
    slug = page?.slug ?? null,
    workstreams: Workstream[] = [frontA],
  ) {
    const props: InternationalizationProviderProps = {
      locale: "pt-BR",
      messages: { "pt-BR": ptBR },
      children: createElement(Workspace, {
        user,
        clients,
        tasks: [],
        summary,
        activityTypes: [],
        workstreams,
        pageClientSlug: slug,
        filter: { clientSlug: slug, status: null, workstreamId: null, search: "", taskCode: null },
      }),
    };
    await act(async () => root.render(createElement(InternationalizationProvider, props)));
    await openForm();
  }

  /** Holds the next create until the test answers it. */
  function holdNextSend() {
    let answer!: (value: unknown) => void;
    createMock.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)) as never);
    return async (value: unknown) => {
      await act(async () => answer(value));
      await openForm();
    };
  }

  const input = (placeholder: string) => host.querySelector<HTMLInputElement>(`input[placeholder="${placeholder}"]`)!;
  const title = () => input("Nova tarefa").value;
  const due = () => input("Sem prazo").value;

  async function type(placeholder: string, value: string) {
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!;
      setter.call(input(placeholder), value);
      input(placeholder).dispatchEvent(new Event("input", { bubbles: true }));
    });
  }

  /** The quick create card: the header has its own front filter, with the same label. */
  function bar(): HTMLElement {
    let element: HTMLElement = input("Nova tarefa");
    while (![...element.querySelectorAll("button")].some((button) => button.textContent?.includes("Adicionar"))) {
      element = element.parentElement!;
    }
    return element;
  }

  /** The combobox of a quick create selector, by its (visually hidden) label; null while not on screen. */
  function selector(label: string): HTMLElement | null {
    return (
      [...bar().querySelectorAll<HTMLElement>('[role="combobox"]')].find((element) => {
        const ids = element.getAttribute("aria-labelledby")?.split(" ") ?? [];
        const names = [
          element.getAttribute("aria-label"),
          element.id ? bar().querySelector(`label[for="${element.id}"]`)?.textContent : null,
          ...ids.map((id) => document.getElementById(id)?.textContent),
        ];
        return names.some((name) => name?.trim() === label);
      }) ?? null
    );
  }

  async function choose(label: string, option: string) {
    const combobox = selector(label)!;
    await act(async () => combobox.click());
    const list = document.getElementById(combobox.getAttribute("aria-controls")!)!;
    const found = [...list.querySelectorAll<HTMLElement>('[role="option"]')].find(
      (element) => element.textContent?.trim() === option,
    );
    expect(found, `option ${option}`).toBeDefined();
    await act(async () => found!.click());
  }

  async function pressEnter() {
    await act(async () => {
      input("Nova tarefa").dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    await openForm();
  }

  async function clickAdd() {
    const button = [...host.querySelectorAll("button")].find((element) => element.textContent?.trim() === "Adicionar")!;
    await act(async () => button.click());
    await openForm();
  }

  async function clickText(text: string) {
    const target = [...host.querySelectorAll<HTMLElement>("a, button")].find(
      (element) => element.textContent?.trim().startsWith(text),
    );
    expect(target, `control ${text}`).toBeDefined();
    await act(async () => target!.click());
  }

  it("A → B → A: B starts empty and A keeps title, front, priority and due date", async () => {
    await open(A);
    await type("Nova tarefa", "Tarefa do A");
    await type("Sem prazo", "20/12/2026");
    await choose("Frente", "Frente A");
    await choose("Prioridade", "Urgente");

    await open(B);
    expect(title()).toBe("");
    expect(due()).toBe("");
    expect(selector("Cliente")).toBeNull();
    expect(selector("Prioridade")!.textContent).toContain("Normal");
    await pressEnter();
    expect(createMock).toHaveBeenLastCalledWith({ clientId: B.id, title: "", priority: "normal" });
    createMock.mockClear();

    await type("Nova tarefa", "Tarefa do B");
    await open(A);
    expect(title()).toBe("Tarefa do A");
    expect(due()).not.toBe("");
    await clickAdd();
    expect(createMock.mock.calls).toEqual([
      [
        {
          clientId: A.id,
          title: "Tarefa do A",
          priority: "urgent",
          workstreamId: frontA.id,
          dueAt: "2026-12-20T12:00:00.000Z",
        },
      ],
    ]);

    await open(B);
    expect(title()).toBe("Tarefa do B");
    await pressEnter();
    expect(createMock).toHaveBeenLastCalledWith({ clientId: B.id, title: "Tarefa do B", priority: "normal" });
  });

  it("Minhas Tarefas with B picked → page C: C starts empty, and back home B and its draft return", async () => {
    await open(null);
    await choose("Cliente", B.name);
    await type("Nova tarefa", "Tarefa do B");

    await open(C);
    expect(title()).toBe("");
    expect(selector("Cliente")).toBeNull();
    await type("Nova tarefa", "Tarefa do C");
    await pressEnter();
    expect(createMock).toHaveBeenLastCalledWith({ clientId: C.id, title: "Tarefa do C", priority: "normal" });

    await open(null);
    expect(selector("Cliente")!.textContent).toContain(B.name);
    expect(title()).toBe("Tarefa do B");
    await pressEnter();
    expect(createMock).toHaveBeenLastCalledWith({ clientId: B.id, title: "Tarefa do B", priority: "normal" });
  });

  it("switching the selector on Minhas Tarefas swaps drafts, so it never shows one client and sends another", async () => {
    await open(null);
    await choose("Cliente", B.name);
    await type("Nova tarefa", "Tarefa do B");
    await choose("Cliente", C.name);
    expect(title()).toBe("");
    await type("Nova tarefa", "Tarefa do C");
    await choose("Cliente", B.name);
    expect(title()).toBe("Tarefa do B");
    await pressEnter();
    expect(createMock.mock.calls).toEqual([[{ clientId: B.id, title: "Tarefa do B", priority: "normal" }]]);
  });

  it("a title typed before picking a client follows the first pick", async () => {
    await open(null);
    await type("Nova tarefa", "Sem destino ainda");
    await pressEnter();
    expect(createMock).not.toHaveBeenCalled();
    await choose("Cliente", B.name);
    expect(title()).toBe("Sem destino ainda");
    await choose("Cliente", C.name);
    expect(title()).toBe("");
  });

  it("keeps each draft while another view replaces the task list", async () => {
    await open(A);
    await type("Nova tarefa", "Tarefa do A");
    await closeForm();
    expect(host.querySelector('input[placeholder="Nova tarefa"]')).toBeNull();
    await clickText("Alertas");
    await openForm();
    expect(title()).toBe("");
    await closeForm();
    await clickText("Voltar às tarefas");
    await openForm();
    expect(title()).toBe("Tarefa do A");
  });

  it("keeps the content when the send fails", async () => {
    await open(A);
    await type("Nova tarefa", "Tarefa do A");
    createMock.mockResolvedValueOnce({ ok: false, error: "Falhou", fieldErrors: {} } as never);
    await pressEnter();
    await open(B);
    expect(title()).toBe("");
    await open(A);
    expect(title()).toBe("Tarefa do A");
  });

  it("a send that finishes after a client switch clears only the draft that was sent", async () => {
    let finish!: (value: never) => void;
    createMock.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)));
    await open(A);
    await type("Nova tarefa", "Tarefa do A");
    await pressEnter();
    await open(B);
    await type("Nova tarefa", "Tarefa do B");
    await act(async () => finish({ ok: true, data: null } as never));
    await openForm();
    expect(title()).toBe("Tarefa do B");
    await open(A);
    expect(title()).toBe("");
  });

  it("a field error from one client's send does not show on another client", async () => {
    await open(A);
    await type("Nova tarefa", "Tarefa do A");
    createMock.mockResolvedValueOnce({ ok: false, error: "x", fieldErrors: { title: "Título recusado" } } as never);
    await pressEnter();
    expect(host.textContent).toContain("Título recusado");
    await open(B);
    expect(host.textContent).not.toContain("Título recusado");
  });

  it("when the open client is archived the text stays with no destination until an explicit pick", async () => {
    await open(A);
    await type("Nova tarefa", "Tarefa do A");
    await open(null, [B, C], A.slug);
    expect(title()).toBe("Tarefa do A");
    expect(selector("Cliente")!.textContent).not.toContain("Cliente B");
    expect(selector("Cliente")!.textContent).not.toContain("Cliente C");
    await pressEnter();
    expect(createMock).not.toHaveBeenCalled();
    await choose("Cliente", C.name);
    await pressEnter();
    expect(createMock).toHaveBeenLastCalledWith({ clientId: C.id, title: "Tarefa do A", priority: "normal" });
  });

  const blur = async () => {
    await act(async () => input("Sem prazo").blur());
  };
  const enterIn = async (field: HTMLElement) => {
    await act(async () => {
      field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    });
  };
  const typeDue = async (text: string) => {
    await act(async () => input("Sem prazo").focus());
    await type("Sem prazo", text);
  };

  const clearDue = async () => {
    await act(async () => bar().querySelector<HTMLElement>('button[aria-label="Limpar Prazo"]')!.click());
  };

  it.each(["20/", "31/02/2027"])("an unfinished due date (%s) does not follow a selector switch", async (text) => {
    await open(null);
    await choose("Cliente", A.name);
    await typeDue(text);
    await blur();
    await choose("Cliente", B.name);
    expect(due()).toBe("");
    expect(bar().textContent).not.toContain(NOT_A_DATE);
  });

  // Issue #108: text that is not a date is never sent, nor does the day before it come back in its place.
  it.each(["31/02/2027", "29/02/2027", "20/", "20/12/", "05/13/2027", "2027/02/31", "abc"])("%s is never sent, nor swapped for the day before it", async (text) => {
    await open(A);
    await type("Nova tarefa", "Tarefa do A");
    await typeDue("12/01/2027");
    await blur();
    await typeDue(text);
    await blur();
    expect(due()).toBe(text);
    expect(bar().textContent).toContain(`“${text}” ${NOT_A_DATE}`);
    expect(bar().textContent).not.toContain("Enter a real date");
    expect(input("Sem prazo").getAttribute("aria-invalid")).toBe("true");

    await clickAdd();
    expect(document.activeElement).toBe(input("Sem prazo"));
    await act(async () => input("Nova tarefa").focus());
    await pressEnter();
    expect(createMock).not.toHaveBeenCalled();
    expect(due()).toBe(text);
    expect(title()).toBe("Tarefa do A");

    await typeDue("29/02/2028");
    await blur();
    expect(bar().textContent).not.toContain(NOT_A_DATE);
    expect(due()).toBe("29/02/2028");
    await clickAdd();
    expect(createMock.mock.calls).toEqual([
      [{ clientId: A.id, title: "Tarefa do A", priority: "normal", dueAt: "2028-02-29T12:00:00.000Z" }],
    ]);
  });

  it.each([
    ["28/02/27", "2027-02-28"],
    ["28/02/2027", "2027-02-28"],
    ["24/12", "2026-12-24"],
    // The day the rejected text stands on inside the field.
    ["20/12/2026", "2026-12-20"],
    ["20/12", "2026-12-20"],
    // The same day number in another month is not that day.
    ["20 de fev", "2026-02-20"],
    ["20 de fev. de 2027", "2027-02-20"],
    ["5 DE MAIO DE 2027", "2027-05-05"],
    ["2027 / 05 / 05", "2027-05-05"],
    ["2027 05 05", "2027-05-05"],
    ["may 5 2027", "2027-05-05"],
    ["5mai2027", "2027-05-05"],
    ["5 de maio, 2027", "2027-05-05"],
    ["31/12/99", "1999-12-31"],
    ["2027-02-20", "2027-02-20"],
    ["20.02.2027", "2027-02-20"],
  ])("a date that is not one corrected to %s sends that day", async (text, day) => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date("2026-12-20T12:00:00-03:00"));
      await open(A);
      await type("Nova tarefa", "Tarefa do A");
      await typeDue("31/02/2027");
      await blur();
      await typeDue(text);
      await blur();
      expect(bar().textContent).not.toContain(NOT_A_DATE);
      await clickAdd();
      expect(createMock.mock.calls).toEqual([
        [{ clientId: A.id, title: "Tarefa do A", priority: "normal", dueAt: `${day}T12:00:00.000Z` }],
      ]);
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([
    ["5 DE MAIO DE 2027", "2027-05-05"],
    ["may 5 2027", "2027-05-05"],
    ["5mai2027", "2027-05-05"],
    ["2027 / 05 / 05", "2027-05-05"],
    ["5 de maio, 2027", "2027-05-05"],
    ["31/12/99", "1999-12-31"],
  ])("a date corrected to %s sent with Enter sends that day", async (text, day) => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date("2026-12-20T12:00:00-03:00"));
      await open(A);
      await type("Nova tarefa", "Tarefa do A");
      await typeDue("31/02/2027");
      await blur();
      await typeDue(text);
      await enterIn(input("Sem prazo"));
      expect(bar().textContent).not.toContain(NOT_A_DATE);
      await clickAdd();
      expect(createMock.mock.calls).toEqual([
        [{ clientId: A.id, title: "Tarefa do A", priority: "normal", dueAt: `${day}T12:00:00.000Z` }],
      ]);
    } finally {
      vi.useRealTimers();
    }
  });

  // DateInput reads each of these as the day that is already there, and then reports nothing.
  describe.each(["blur", "Enter"])("left with %s", (leave) => {
    it.each([
      ["13/05/2027", "05/13/2027"],
      ["03/03/2027", "2027/02/31"],
      ["20/12/2026", "20/12/"],
      ["20/12/2026", "20/13/2027x"],
      ["31/02/2027", "20/13/2027x"],
    ])("%s changed to %s is not sent", async (before, text) => {
      vi.useFakeTimers({ toFake: ["Date"] });
      try {
        vi.setSystemTime(new Date("2026-12-20T12:00:00-03:00"));
        await open(A);
        await type("Nova tarefa", "Tarefa do A");
        await typeDue(before);
        await blur();
        await typeDue(text);
        if (leave === "Enter") await enterIn(input("Sem prazo"));
        else await blur();
        expect(due()).toBe(text);
        expect(bar().textContent).toContain(`“${text}” ${NOT_A_DATE}`);
        await clickAdd();
        expect(createMock).not.toHaveBeenCalled();
      } finally {
        vi.useRealTimers();
      }
    });
  });

  it.each(["31/02/2027", "05/13/2027", "20/"])("a calendar pick replaces %s and is sent", async (text) => {
    await open(A);
    await type("Nova tarefa", "Tarefa do A");
    await typeDue(text);
    await blur();
    const picked = await pickDay(bar(), 15);
    expect(bar().textContent).not.toContain(NOT_A_DATE);
    expect(due()).toBe(picked.split("-").reverse().join("/"));
    await clickAdd();
    expect(createMock.mock.calls).toEqual([
      [{ clientId: A.id, title: "Tarefa do A", priority: "normal", dueAt: `${picked}T12:00:00.000Z` }],
    ]);
  });

  const openOnTouch = async () => {
    const isCoarse = (query: string) => query.includes("coarse");
    window.matchMedia = ((query: string) => ({
      matches: isCoarse(query),
      media: query,
      onchange: null,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      addListener: () => undefined,
      removeListener: () => undefined,
      dispatchEvent: () => false,
    })) as typeof window.matchMedia;
    await open(A);
    await type("Nova tarefa", "Tarefa do A");
  };
  const nativeField = () => bar().querySelector<HTMLInputElement>('input[type="date"]')!;
  /** What Chrome does with a key in its date field; as there, writing the value from code forgets the bad input. */
  const keyNative = async (value: string, badInput: boolean) => {
    const field = nativeField();
    await act(async () => field.focus());
    const proto = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!;
    const validity = { badInput };
    Object.defineProperty(field, "validity", { configurable: true, value: validity });
    await act(async () => {
      proto.set!.call(field, value);
      Object.defineProperty(field, "value", {
        configurable: true,
        get: () => proto.get!.call(field),
        set: (next) => {
          validity.badInput = false;
          proto.set!.call(field, next);
        },
      });
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
  };
  const typeNative = async (value: string, badInput: boolean) => {
    await keyNative(value, badInput);
    await act(async () => nativeField().blur());
  };

  it("the browser's own date field, on touch, holds the send while its date is wrong or unfinished", async () => {
    await openOnTouch();
    await typeNative("2027-01-31", false);
    expect(bar().textContent).not.toContain(NOT_A_DATE);
    // The month changed to 02: the browser answers with an empty value and badInput.
    await typeNative("", true);
    expect(bar().textContent).toContain(NOT_A_DATE);
    await clickAdd();
    expect(createMock).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(nativeField());

    await typeNative("2027-02-28", false);
    expect(bar().textContent).not.toContain(NOT_A_DATE);
    await typeNative("", true);
    await typeNative("", false);
    expect(bar().textContent).not.toContain(NOT_A_DATE);
    await typeNative("2027-02-27", false);
    await clickAdd();
    expect(createMock.mock.calls).toEqual([
      [{ clientId: A.id, title: "Tarefa do A", priority: "normal", dueAt: "2027-02-27T12:00:00.000Z" }],
    ]);
  });

  it.each(["blur", "Enter"])("one key that makes the browser's date impossible holds the send (%s)", async (leave) => {
    await openOnTouch();
    await typeNative("2027-01-31", false);
    await keyNative("", true);
    expect(nativeField().validity.badInput).toBe(true);
    if (leave === "Enter") await enterIn(nativeField());
    else await act(async () => nativeField().blur());
    expect(bar().textContent).toContain(NOT_A_DATE);
    await clickAdd();
    expect(createMock).not.toHaveBeenCalled();
  });

  it("a date cleared in the browser's own field does not come back when the field is left", async () => {
    await openOnTouch();
    await typeNative("2027-02-28", false);
    // The button keeps the focus in the field, where the browser still holds the date.
    await act(async () => nativeField().focus());
    await clearDue();
    await act(async () => nativeField().blur());
    expect(nativeField().value).toBe("");
    await clickAdd();
    expect(createMock.mock.calls).toEqual([[{ clientId: A.id, title: "Tarefa do A", priority: "normal" }]]);
  });

  it("erasing the text that is not a date leaves the task with no due date", async () => {
    await open(A);
    await type("Nova tarefa", "Tarefa do A");
    await typeDue("12/01/2027");
    await blur();
    await typeDue("31/02/2027");
    await blur();
    await typeDue("");
    await blur();
    expect(bar().textContent).not.toContain(NOT_A_DATE);
    await clickAdd();
    expect(createMock.mock.calls).toEqual([[{ clientId: A.id, title: "Tarefa do A", priority: "normal" }]]);
  });

  it("a rejected due date keeps holding its own draft after a client switch", async () => {
    await open(A);
    await type("Nova tarefa", "Tarefa do A");
    await typeDue("12/01/2027");
    await blur();
    await typeDue("31/02/2027");
    await blur();

    await open(B);
    expect(bar().textContent).not.toContain(NOT_A_DATE);
    await type("Nova tarefa", "Tarefa do B");
    await pressEnter();
    expect(createMock.mock.calls).toEqual([[{ clientId: B.id, title: "Tarefa do B", priority: "normal" }]]);
    createMock.mockClear();

    await open(A);
    expect(due()).toBe("31/02/2027");
    expect(bar().textContent).toContain(`“31/02/2027” ${NOT_A_DATE}`);
    await act(async () => input("Nova tarefa").focus());
    await pressEnter();
    expect(createMock).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(input("Sem prazo"));

    await blur();
    await pressEnter();
    expect(createMock).not.toHaveBeenCalled();

    await clearDue();
    expect(due()).toBe("");
    expect(bar().textContent).not.toContain(NOT_A_DATE);
    await pressEnter();
    expect(createMock.mock.calls).toEqual([[{ clientId: A.id, title: "Tarefa do A", priority: "normal" }]]);
  });

  it("a rejected due date typed before picking a client follows the first pick", async () => {
    await open(null);
    await type("Nova tarefa", "Sem destino ainda");
    await typeDue("31/02/2027");
    await blur();
    await choose("Cliente", B.name);
    expect(bar().textContent).toContain(`“31/02/2027” ${NOT_A_DATE}`);
    await clickAdd();
    expect(createMock).not.toHaveBeenCalled();
  });

  it("a due date rejected while a send is on the way stays for the next task", async () => {
    await open(null);
    await choose("Cliente", B.name);
    await type("Nova tarefa", "Primeira");
    const answer = holdNextSend();
    await pressEnter();
    await typeDue("31/02/2027");
    await blur();
    await answer(ok);
    expect(title()).toBe("");
    expect(selector("Cliente")!.textContent).toContain(B.name);
    expect(due()).toBe("31/02/2027");
    expect(bar().textContent).toContain(`“31/02/2027” ${NOT_A_DATE}`);
  });

  it("shows the due date with its year, and an edit of that text keeps the year", async () => {
    await open(A);
    await typeDue("12/01/2028");
    await blur();
    expect(due()).toBe("12/01/2028");
    await typeDue("13/01/2028");
    await blur();
    expect(due()).toBe("13/01/2028");
  });

  it("the X takes only the due date away and sends nothing", async () => {
    await open(A);
    await type("Nova tarefa", "Tarefa do A");
    await typeDue("05/01/2027");
    await blur();
    await clearDue();
    expect(due()).toBe("");
    expect(title()).toBe("Tarefa do A");
    expect(createMock).not.toHaveBeenCalled();
  });

  it("a due date still focused when the page changes is not committed to the new client", async () => {
    await open(A);
    await typeDue("20/12");
    await open(B);
    expect(due()).toBe("");
    await blur();
    await pressEnter();
    expect(createMock).toHaveBeenLastCalledWith({ clientId: B.id, title: "", priority: "normal" });
  });

  it.each([
    ["untouched", null, "urgent"],
    ["explicitly Normal", "Normal", "normal"],
  ])("a title typed with no client takes the client's priority only when priority was %s", async (_n, pick, sent) => {
    await open(A);
    await choose("Prioridade", "Urgente");
    await open(null);
    await type("Nova tarefa", "Sem destino ainda");
    if (pick) {
      await choose("Prioridade", "Urgente");
      await choose("Prioridade", pick);
    }
    await choose("Cliente", A.name);
    await pressEnter();
    expect(createMock).toHaveBeenLastCalledWith({ clientId: A.id, title: "Sem destino ainda", priority: sent });
  });

  it("a due date chosen again while the send is on the way belongs to the next task", async () => {
    await open(A);
    await type("Nova tarefa", "Primeira");
    await type("Sem prazo", "20/12/2027");
    const answer = holdNextSend();
    await pressEnter();
    await type("Nova tarefa", "Segunda");
    await type("Sem prazo", "21/12/2027");
    await type("Sem prazo", "20/12/2027");
    await answer(ok);
    expect(title()).toBe("Segunda");
    await pressEnter();
    expect(createMock).toHaveBeenLastCalledWith({
      clientId: A.id,
      title: "Segunda",
      priority: "normal",
      dueAt: "2027-12-20T12:00:00.000Z",
    });
  });

  it("a refusal that arrives under another client is announced with the client's name", async () => {
    await open(null);
    await choose("Cliente", A.name);
    await type("Nova tarefa", "Do A");
    const answer = holdNextSend();
    await pressEnter();
    await choose("Cliente", B.name);
    await answer(refused({ clientId: "Cliente arquivado não recebe tarefas novas." }));
    expect(toasts()).toEqual(["A tarefa de Cliente A não foi criada: Cliente arquivado não recebe tarefas novas."]);
    expect(bar().textContent).not.toContain("Cliente arquivado");
  });

  it("each draft keeps its own field errors", async () => {
    await open(A);
    createMock.mockResolvedValueOnce(refused({ title: "Título do A" }) as never);
    await pressEnter();
    await open(B);
    createMock.mockResolvedValueOnce(refused({ title: "Título do B" }) as never);
    await pressEnter();
    expect(bar().textContent).toContain("Título do B");
    await open(A);
    expect(bar().textContent).toContain("Título do A");
    expect(bar().textContent).not.toContain("Título do B");
  });

  it("a late refusal does not mark a title written after the send", async () => {
    await open(A);
    const answer = holdNextSend();
    await pressEnter();
    await closeForm();
    await clickText("Alertas");
    await clickText("Tarefas");
    await openForm();
    await type("Nova tarefa", "Fechar relatório");
    await answer(refused({ title: "Título: obrigatório." }));
    expect(bar().textContent).not.toContain("Título: obrigatório.");
    expect(toasts()).toEqual(["A tarefa de Cliente A não foi criada: Título: obrigatório."]);
  });

  it("archiving the open client shows its draft even when a draft with no client already exists", async () => {
    await open(null);
    await type("Nova tarefa", "Sem cliente");
    await open(A);
    await type("Nova tarefa", "Do A");
    await open(null, [B, C], A.slug);
    expect(title()).toBe("Do A");
    await pressEnter();
    expect(createMock).not.toHaveBeenCalled();
    await open(null, [B, C]);
    expect(title()).toBe("Sem cliente");
    await open(null, [B, C], A.slug);
    expect(title()).toBe("Do A");
    await open(null, [A, B, C]);
    await open(A);
    expect(title()).toBe("Do A");
  });

  it("a client leaving the list while its send succeeds does not bring the sent text back", async () => {
    await open(A);
    await type("Nova tarefa", "Primeira");
    await type("Sem prazo", "20/12/2027");
    const answer = holdNextSend();
    await pressEnter();
    await open(null, [B, C], A.slug);
    await answer(ok);
    expect(title()).toBe("");
    expect(due()).toBe("");
  });

  it("a client refusal is announced when its selector left the screen with the same client", async () => {
    await open(null);
    await choose("Cliente", A.name);
    await type("Nova tarefa", "Enviar proposta");
    const answer = holdNextSend();
    await pressEnter();
    await open(A);
    await answer(refused({ clientId: "Cliente arquivado não recebe tarefas novas." }));
    expect(toasts()).toEqual(["A tarefa de Cliente A não foi criada: Cliente arquivado não recebe tarefas novas."]);
  });

  it("a front refusal is announced when the front left the bar", async () => {
    await open(A);
    await type("Nova tarefa", "Publicar");
    await choose("Frente", "Frente A");
    const answer = holdNextSend();
    await pressEnter();
    await open(A, [A, B, C], A.slug, []);
    await answer(refused({ workstreamId: "Frente arquivada." }));
    expect(toasts()).toEqual(["A tarefa de Cliente A não foi criada: Frente arquivada."]);
  });

  it("a valid title does not inherit the empty title error of the client it is taken to", async () => {
    await open(A);
    createMock.mockResolvedValueOnce(refused({ title: "Título: obrigatório." }) as never);
    await pressEnter();
    await open(null);
    await type("Nova tarefa", "Preparar campanha");
    await pressEnter();
    await choose("Cliente", A.name);
    expect(title()).toBe("Preparar campanha");
    expect(bar().textContent).not.toContain("Título: obrigatório.");
  });

  it("a refusal for the old client does not mark the one picked while the send was on the way", async () => {
    await open(null);
    await choose("Cliente", A.name);
    await type("Nova tarefa", "Do A");
    const answer = holdNextSend();
    await pressEnter();
    await open(null, [B, C]);
    await choose("Cliente", B.name);
    await answer(refused({ clientId: "Cliente arquivado não recebe tarefas novas." }));
    expect(title()).toBe("Do A");
    expect(bar().textContent).not.toContain("Cliente arquivado");
    expect(toasts()).toEqual(["A tarefa de Cliente A não foi criada: Cliente arquivado não recebe tarefas novas."]);
  });

  it("focusing the due date while the send is on the way is not an edit", async () => {
    await open(A);
    await type("Nova tarefa", "Primeira");
    await type("Sem prazo", "20/12/2027");
    const answer = holdNextSend();
    await pressEnter();
    await act(async () => input("Sem prazo").focus());
    await blur();
    await answer(ok);
    expect(title()).toBe("");
    expect(due()).toBe("");
  });

  it("the error of a front that left the bar does not sit on the selector of the others", async () => {
    const other = { ...frontA, id: "frente-a2-id", name: "Frente A2" };
    await open(A, [A, B, C], A.slug, [frontA, other]);
    await type("Nova tarefa", "Publicar");
    await choose("Frente", "Frente A");
    const answer = holdNextSend();
    await pressEnter();
    await open(A, [A, B, C], A.slug, [other]);
    await answer(refused({ workstreamId: "Frente arquivada." }));
    expect(toasts()).toEqual(["A tarefa de Cliente A não foi criada: Frente arquivada."]);
    expect(bar().textContent).not.toContain("Frente arquivada.");
  });
});
