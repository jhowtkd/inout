// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { DirectorSummary } from "@/app/_components/workspace/DirectorSummary";
import type { ClientSummary } from "@/data/types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function stubMatchMedia(isPhone = false) {
  window.matchMedia = ((query: string) => ({
    matches: isPhone && query.includes("767"),
    media: query,
    onchange: null,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
    dispatchEvent: () => false,
  })) as typeof window.matchMedia;
}

function makeClient(overrides: Partial<ClientSummary> = {}): ClientSummary {
  return {
    id: "client-1",
    name: "Loja Aurora",
    slug: "loja-aurora",
    channel: "meta_ads",
    healthStatus: "ok",
    slaTargetMinutes: null,
    archivedAt: null,
    createdAt: new Date("2027-01-10T12:00:00.000Z"),
    updatedAt: new Date("2027-01-10T12:00:00.000Z"),
    openTaskCount: 1,
    openRootTaskCount: 1,
    totalTaskCount: 2,
    connectedAdAccountCount: 0,
    ...overrides,
  };
}

describe("DirectorSummary ad-account CTA (F-16)", () => {
  let host: HTMLElement | null = null;
  let root: Root | null = null;

  beforeEach(() => {
    stubMatchMedia(false);
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    if (root) {
      await act(async () => root!.unmount());
      root = null;
    }
    host?.remove();
    host = null;
  });

  it("opens the account dialog directly when there is a single client with no connected account", async () => {
    const only = makeClient();
    const onManageAccounts = vi.fn();

    await act(async () => {
      root!.render(
        createElement(DirectorSummary, {
          clients: [only],
          onBack: vi.fn(),
          onManageAccounts,
        }),
      );
    });

    const cta = [...host!.querySelectorAll("button")].find((button) => button.textContent?.trim() === "Conectar Meta Ads");
    expect(cta).toBeDefined();

    await act(async () => {
      cta!.click();
    });

    expect(onManageAccounts).toHaveBeenCalledTimes(1);
    expect(onManageAccounts).toHaveBeenCalledWith(only);
    expect(document.querySelector("dialog[open]")).toBeNull();
  });

  it("opens a client picker dialog when multiple clients lack connected accounts", async () => {
    const first = makeClient({ id: "c1", name: "Loja Aurora", slug: "loja-aurora" });
    const second = makeClient({ id: "c2", name: "Clínica Horizonte", slug: "clinica-horizonte", channel: "both" });
    const onManageAccounts = vi.fn();

    await act(async () => {
      root!.render(
        createElement(DirectorSummary, {
          clients: [first, second],
          onBack: vi.fn(),
          onManageAccounts,
        }),
      );
    });

    const cta = [...host!.querySelectorAll("button")].find((button) => button.textContent?.trim() === "Conectar Meta Ads");
    expect(cta).toBeDefined();

    await act(async () => {
      cta!.click();
    });

    expect(onManageAccounts).not.toHaveBeenCalled();
    const dialog = document.querySelector("dialog[open]");
    expect(dialog?.textContent).toContain("Conectar Meta Ads");
    expect(dialog?.textContent).toContain("Loja Aurora");
    expect(dialog?.textContent).toContain("Clínica Horizonte");

    const pickSecond = dialog!.querySelector<HTMLButtonElement>('button[aria-label="Escolher Clínica Horizonte"]');
    expect(pickSecond).not.toBeNull();

    await act(async () => {
      pickSecond!.click();
    });

    expect(onManageAccounts).toHaveBeenCalledTimes(1);
    expect(onManageAccounts).toHaveBeenCalledWith(second);
    expect(document.querySelector("dialog[open]")).toBeNull();
  });

  it("hides the CTA when at least one client has a connected account or no handler is provided", async () => {
    await act(async () => {
      root!.render(
        createElement(DirectorSummary, {
          clients: [makeClient({ connectedAdAccountCount: 1 })],
          onBack: vi.fn(),
          onManageAccounts: vi.fn(),
        }),
      );
    });
    expect(host!.textContent).not.toContain("Conectar Meta Ads");

    await act(async () => {
      root!.render(
        createElement(DirectorSummary, {
          clients: [makeClient({ connectedAdAccountCount: 0 })],
          onBack: vi.fn(),
        }),
      );
    });
    expect(host!.textContent).not.toContain("Conectar Meta Ads");
  });
});

describe("DirectorSummary indicators (#123)", () => {
  let host: HTMLElement;
  let root: Root;

  beforeEach(() => {
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
  });

  async function indicators(clients: ClientSummary[], isPhone: boolean) {
    stubMatchMedia(isPhone);
    await act(async () => root.render(createElement(DirectorSummary, { clients, onBack: vi.fn() })));
    return [...host.querySelectorAll("dl")].map((list) => [
      list.querySelector("dt")?.textContent,
      list.querySelector("dd")?.textContent,
    ]);
  }

  it.each([false, true])("pairs each value with its metric and keeps numbers out of the headings (phone: %s)", async (isPhone) => {
    expect(
      await indicators(
        [
          makeClient({ id: "c1", healthStatus: "critical", openTaskCount: 1250, totalTaskCount: 3730 }),
          makeClient({ id: "c2", healthStatus: "warning", openTaskCount: 0, totalTaskCount: 10 }),
        ],
        isPhone,
      ),
    ).toEqual([
      ["Clientes em estado crítico", "1"],
      ["Clientes em atenção", "1"],
      ["Tarefas em aberto (com filhas)", "1.250"],
      ["Concluídas (com filhas)", "2.490/3.740"],
    ]);
    const headings = [...host.querySelectorAll("h1, h2, h3")].map((heading) => heading.textContent);
    expect(headings).toHaveLength(1);
    expect(headings[0]).toMatch(/^Contas de anúncio em /);

    expect((await indicators([], isPhone)).map(([, value]) => value)).toEqual(["0", "0", "0", "0/0"]);
  });
});
