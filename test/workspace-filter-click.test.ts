// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";

// Records every address the workspace asks the router for, so the test reads the navigation the click sent.
const hoisted = vi.hoisted(() => ({ replaced: [] as string[] }));
vi.mock("next/cache", () => ({ refresh: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({
    replace: (url: string) => {
      hoisted.replaced.push(url);
    },
  }),
}));

vi.mock("@/app/assistant-actions", () => ({ askAction: vi.fn(), newChatAction: vi.fn() }));
import { askAction } from "@/app/assistant-actions";
import { Workspace } from "@/app/_components/workspace/Workspace";
import { parseWorkspaceFilter } from "@/app/workspace-filter";
import type { AuthUser } from "@/auth/users";
import type { AgentAlertListItem, ClientSummary, CompanionSummary, Workstream } from "@/data/types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
{
  // Desktop viewport: happy-dom's own matchMedia would count its default width as compact.
  window.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  })) as typeof window.matchMedia;
}

const user: AuthUser = {
  id: "user-ficticio",
  email: "equipe@agencia.example.test",
  name: "Equipe Fictícia",
  avatarUrl: null,
  role: "member",
};

const summary: CompanionSummary = { openTaskCount: 0, warnings: [], warningCount: 0 };

function client(id: string, name: string, slug: string): ClientSummary {
  return {
    id,
    name,
    slug,
    channel: "other",
    healthStatus: "ok",
    slaTargetMinutes: null,
    archivedAt: null,
    createdAt: new Date("2027-01-10T12:00:00.000Z"),
    updatedAt: new Date("2027-01-10T12:00:00.000Z"),
    openTaskCount: 0,
    totalTaskCount: 0,
    connectedAdAccountCount: 0,
  };
}

const LOJA = client("loja-id", "Loja Vento Sul", "loja-vento-sul");
const CLINICA = client("clinica-id", "Clínica Horizonte", "clinica-horizonte");

// A front of the shop only: keeping it while the address names the clinic asks the database for two
// filters at once, so the list comes back empty even when the clinic has tasks.
const FRONT_LOJA_ID = "123e4567-e89b-12d3-a456-426614174000";
const FRONT_LOJA: Workstream = {
  id: FRONT_LOJA_ID,
  clientId: LOJA.id,
  name: "Graduação",
  position: 0,
  archivedAt: null,
  createdAt: new Date("2027-01-10T12:00:00.000Z"),
  updatedAt: new Date("2027-01-10T12:00:00.000Z"),
};

function clinicAlert(): AgentAlertListItem {
  return {
    id: "alerta-clinica",
    agent: "meta_ads",
    clientId: CLINICA.id,
    adAccountId: null,
    kind: "overspend_month",
    severity: "critical",
    state: "open",
    title: "Gasto acima da verba",
    detail: "A conta gastou acima do planejado. Fonte: Meta Ads.",
    metrics: {},
    dataAsOf: "2027-01-09",
    dedupeKey: "conta-clinica:overspend_month:2027-01",
    lastNotifiedAt: new Date("2027-01-10T12:00:00.000Z"),
    createdTaskId: null,
    acknowledgedBy: null,
    createdAt: new Date("2027-01-10T12:00:00.000Z"),
    updatedAt: new Date("2027-01-10T12:00:00.000Z"),
    clientName: CLINICA.name,
    clientSlug: CLINICA.slug,
    accountName: null,
  };
}

function buttonByLabel(scope: HTMLElement, label: string): HTMLButtonElement {
  const button = [...scope.querySelectorAll("button")].find((element) => element.textContent === label);
  if (!button) throw new Error(`button "${label}" not found`);
  return button as HTMLButtonElement;
}

function lastLandedFilter() {
  expect(hoisted.replaced.length).toBeGreaterThan(0);
  const url = hoisted.replaced[hoisted.replaced.length - 1];
  const query = url.includes("?") ? url.slice(url.indexOf("?") + 1) : "";
  return { url, filter: parseWorkspaceFilter(Object.fromEntries(new URLSearchParams(query))) };
}

async function typeSearch(container: HTMLElement, value: string): Promise<void> {
  const input = container.querySelector<HTMLInputElement>('input[type="search"]');
  if (!input) throw new Error("search input not found");
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set;
  await act(async () => {
    if (setter) setter.call(input, value);
    else input.value = value;
    input.dispatchEvent(new window.Event("input", { bubbles: true }));
  });
}

function searchValue(container: HTMLElement): string {
  const input = container.querySelector<HTMLInputElement>('input[type="search"]');
  if (!input) throw new Error("search input not found");
  return input.value;
}

describe("Workspace filter click (real path)", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", async () => Response.json({ overview: null }));
    hoisted.replaced.length = 0;
    // Freeze the debounce clock: the click below must be the only thing that submits the search.
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("keeps Hoje in the address when the pending search is sent after the view changed", async () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    try {
      await act(async () => {
        root.render(
          createElement(Workspace, {
            user,
            clients: [LOJA],
            tasks: [],
            summary,
            activityTypes: [],
            workstreams: [],
            filter: { clientSlug: null, status: null, workstreamId: null, search: "", taskCode: null },
            pageClientSlug: null,
          }),
        );
      });
      await typeSearch(container, "Enviar");
      const hoje = [...container.querySelectorAll("button")].find((button) => button.textContent === "Hoje");
      if (!hoje) throw new Error("Hoje side nav item not found");
      await act(async () => {
        hoje.click();
      });
      await act(async () => {
        vi.advanceTimersByTime(310);
      });
      expect(lastLandedFilter().url).toBe("/?busca=Enviar&visao=hoje");
    } finally {
      await act(async () => root.unmount());
      container.remove();
    }
  });

  it("records the clicked search, so its late landing keeps the text typed after the click", async () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    let root: Root | undefined;
    try {
      root = createRoot(container);
      const workspaceRoot = root;
      const clients = [LOJA, CLINICA];
      await act(async () => {
        workspaceRoot.render(
          createElement(Workspace, {
            user,
            clients,
            tasks: [],
            summary,
            activityTypes: [],
            workstreams: [],
            filter: { clientSlug: null, status: null, workstreamId: null, search: "", taskCode: null },
            pageClientSlug: null,
          }),
        );
      });

      await typeSearch(container, "sal");

      // The real client entry in the side navigation: not the quick bar selector combobox.
      const lojaItem = [...container.querySelectorAll("button")].find(
        (button) => button.textContent.includes(LOJA.name) && button.getAttribute("role") !== "combobox",
      );
      if (!lojaItem) throw new Error("client side nav item not found");
      await act(async () => {
        lojaItem.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
      });
      await act(async () => {});

      // The click itself navigates with the typed search...
      expect(hoisted.replaced.some((url) => url.includes(`cliente=${LOJA.slug}`) && url.includes("busca=sal"))).toBe(true);

      await typeSearch(container, "saldo");

      // ...and when that navigation lands late, from the server, the field keeps what was typed after it.
      await act(async () => {
        workspaceRoot.render(
          createElement(Workspace, {
            user,
            clients,
            tasks: [],
            summary,
            activityTypes: [],
            workstreams: [],
            filter: { clientSlug: LOJA.slug, status: null, workstreamId: null, search: "sal", taskCode: null },
            pageClientSlug: LOJA.slug,
          }),
        );
      });
      expect(searchValue(container)).toBe("saldo");
    } finally {
      if (root) {
        const workspaceRoot = root;
        await act(async () => workspaceRoot.unmount());
      }
      container.remove();
    }
  });

  it("keeps text typed after a debounced long search, when its late landing returns the page-applied search", async () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    let root: Root | undefined;
    try {
      root = createRoot(container);
      const workspaceRoot = root;
      const clients = [LOJA, CLINICA];
      await act(async () => {
        workspaceRoot.render(
          createElement(Workspace, {
            user,
            clients,
            tasks: [],
            summary,
            activityTypes: [],
            workstreams: [],
            filter: { clientSlug: null, status: null, workstreamId: null, search: "", taskCode: null },
            pageClientSlug: null,
          }),
        );
      });

      // No click: paste a long search and let the pause send it on its own.
      await typeSearch(container, "a".repeat(201));
      await act(async () => {
        vi.advanceTimersByTime(300);
      });
      await act(async () => {});

      // The pause asked the router for an address; the page that answers applies its own cleanup
      // to that address, so the search it lands with is read back through the real parser.
      expect(hoisted.replaced.length).toBeGreaterThan(0);
      const sentUrl = hoisted.replaced[hoisted.replaced.length - 1];
      const query = sentUrl.includes("?") ? sentUrl.slice(sentUrl.indexOf("?") + 1) : "";
      const landed = parseWorkspaceFilter(Object.fromEntries(new URLSearchParams(query)));
      expect(landed.search).toHaveLength(200);

      await typeSearch(container, "saldo");

      // That late landing arrives from the server while "saldo" is in the field.
      await act(async () => {
        workspaceRoot.render(
          createElement(Workspace, {
            user,
            clients,
            tasks: [],
            summary,
            activityTypes: [],
            workstreams: [],
            filter: landed,
            pageClientSlug: landed.clientSlug,
          }),
        );
      });
      expect(searchValue(container)).toBe("saldo");
    } finally {
      if (root) {
        const workspaceRoot = root;
        await act(async () => workspaceRoot.unmount());
      }
      container.remove();
    }
  });

  it("drops the previous client's front when opening a client from an alert", async () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    let root: Root | undefined;
    try {
      root = createRoot(container);
      const workspaceRoot = root;
      // The analyst filters the shop by its own front, then follows the clinic alert.
      await act(async () => {
        workspaceRoot.render(
          createElement(Workspace, {
            user,
            clients: [LOJA, CLINICA],
            tasks: [],
            summary,
            activityTypes: [],
            workstreams: [FRONT_LOJA],
            alerts: [clinicAlert()],
            filter: { clientSlug: LOJA.slug, status: null, workstreamId: FRONT_LOJA_ID, search: "", taskCode: null },
            pageClientSlug: LOJA.slug,
            initialView: "alerts",
          }),
        );
      });

await act(async () => {
        buttonByLabel(container, "Abrir cliente").dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
      });
      await act(async () => {});

      const { url, filter } = lastLandedFilter();
      expect(filter.clientSlug).toBe(CLINICA.slug);
      // The shop front must not travel to the clinic: together they return an empty list.
      expect(filter.workstreamId).toBeNull();
      expect(url).not.toContain("frente=");
    } finally {
      if (root) {
        const workspaceRoot = root;
        await act(async () => workspaceRoot.unmount());
      }
      container.remove();
    }
  });

  it.each([
    [null, { client: LOJA.slug, front: FRONT_LOJA_ID }],
    ["Alertas do Agente", { client: null, front: null }],
    ["Resumo Diretoria", { client: null, front: null }],
  ] as const)("sends only visible task filters to the chat after menu selection %s", async (menu, screen) => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    try {
      vi.mocked(askAction).mockClear().mockResolvedValueOnce({ id: "chat", answer: "OK", error: null });
      await act(async () => root.render(createElement(Workspace, {
        user, clients: [LOJA], tasks: [], summary, activityTypes: [], workstreams: [FRONT_LOJA],
        initialChat: { id: null, turns: [] },
        filter: { clientSlug: LOJA.slug, status: null, workstreamId: FRONT_LOJA_ID, search: "", taskCode: null },
        pageClientSlug: LOJA.slug,
      })));
      if (menu) {
        const item = [...container.querySelectorAll("button")].find(b => b.textContent.includes(menu));
        if (!item) throw new Error("menu item not found");
        await act(async () => item.click());
      }
      const question = "Tem algum alerta aberto?";
      await act(async () => buttonByLabel(container, question).click());
      expect(askAction).toHaveBeenLastCalledWith({ id: null, question, screen });
    } finally {
      await act(async () => root.unmount());
      container.remove();
    }
  });

  it("drops the previous client's front when opening a client from the alerts view", async () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    let root: Root | undefined;
    try {
      root = createRoot(container);
      const workspaceRoot = root;
      await act(async () => {
        workspaceRoot.render(
          createElement(Workspace, {
            user,
            clients: [LOJA, CLINICA],
            tasks: [],
            summary,
            activityTypes: [],
            workstreams: [FRONT_LOJA],
            alerts: [clinicAlert()],
            filter: { clientSlug: LOJA.slug, status: null, workstreamId: FRONT_LOJA_ID, search: "", taskCode: null },
            pageClientSlug: LOJA.slug,
          }),
        );
      });

      const alertsItem = [...container.querySelectorAll("button")].find((button) =>
        button.textContent.includes("Alertas do Agente"),
      );
      if (!alertsItem) throw new Error("alerts side nav item not found");
      await act(async () => {
        alertsItem.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
      });
      await act(async () => {});
      hoisted.replaced.length = 0;

      // The Companion stays beside the view, so click the table row action, not the banner one.
      const table = container.querySelector("table") as HTMLElement | null;
      if (!table) throw new Error("alerts table not found");
      await act(async () => {
        buttonByLabel(table, "Abrir cliente").dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
      });
      await act(async () => {});

      const { url, filter } = lastLandedFilter();
      expect(filter.clientSlug).toBe(CLINICA.slug);
      expect(filter.workstreamId).toBeNull();
      expect(url).not.toContain("frente=");
    } finally {
      if (root) {
        const workspaceRoot = root;
        await act(async () => workspaceRoot.unmount());
      }
      container.remove();
    }
  });
});
