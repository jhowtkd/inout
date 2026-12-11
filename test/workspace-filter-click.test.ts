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

import { Workspace } from "@/app/_components/workspace/Workspace";
import { parseWorkspaceFilter } from "@/app/workspace-filter";
import type { AuthUser } from "@/auth/users";
import type { ClientSummary, CompanionSummary } from "@/data/types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
if (!window.matchMedia) {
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
  };
}

const LOJA = client("loja-id", "Loja Vento Sul", "loja-vento-sul");
const CLINICA = client("clinica-id", "Clínica Horizonte", "clinica-horizonte");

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
    hoisted.replaced.length = 0;
    // Freeze the debounce clock: the click below must be the only thing that submits the search.
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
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
            filter: { clientSlug: null, status: null, workstreamId: null, search: "" },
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
            filter: { clientSlug: LOJA.slug, status: null, workstreamId: null, search: "sal" },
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
            filter: { clientSlug: null, status: null, workstreamId: null, search: "" },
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
});
