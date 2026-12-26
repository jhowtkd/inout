import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  connection: async () => undefined,
}));
vi.mock("next/navigation", () => ({
  redirect: (url: string): never => {
    throw new Error(`redirected to ${url}`);
  },
}));
const auth = vi.hoisted(() => ({ session: null as { user: { id: string } } | null }));
vi.mock("@/auth/session", () => ({ getCurrentSession: async () => auth.session }));
vi.mock("@/data", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/data")>()),
  getTaskByCode: async (code: string) => {
    if (code !== "IN-10") throw new Error("Tarefa não encontrada.");
    return { title: "Plano de mídia" };
  },
  listActiveClientRefs: async () => [
    { id: "client-a", name: "Loja Vento Sul", slug: "loja-vento-sul" },
  ],
}));

import { generateMetadata } from "@/app/page";

type Params = Record<string, string | string[] | undefined>;

async function titleFor(searchParams: Params) {
  const metadata = await generateMetadata({ searchParams: Promise.resolve(searchParams) });
  return metadata.title;
}

beforeEach(() => {
  auth.session = { user: { id: "user-a" } };
});
afterEach(() => {
  vi.unstubAllEnvs();
});

describe("home page tab title from the address (#116 UX-22)", () => {
  it("names the view from ?visao=, so a reload or a new tab does not open as Tarefas", async () => {
    expect(await titleFor({ visao: "tarefas" })).toBe("Tarefas · Inout");
    expect(String(await titleFor({}))).toMatch(/^Hoje, .* · Inout$/);
    expect(await titleFor({ visao: "clientes" })).toBe("Clientes · Inout");
    expect(await titleFor({ visao: "alertas" })).toBe("Alertas Preventivos do Agente · Inout");
    expect(await titleFor({ visao: "diretoria" })).toBe("Resumo Executivo · Diretoria · Inout");
    expect(await titleFor({ atraso: "todas" })).toBe("Atrasadas · Inout");
    expect(String(await titleFor({ visao: "hoje" }))).toMatch(/^Hoje, .* · Inout$/);
  });

  it("names the client from ?cliente= when there is no other view", async () => {
    expect(await titleFor({ cliente: "loja-vento-sul" })).toBe("Loja Vento Sul · Inout");
    expect(await titleFor({ cliente: "loja-vento-sul", visao: "tarefas" })).toBe("Loja Vento Sul · Inout");
    expect(await titleFor({ cliente: "nao-existe" })).toBe("Cliente · Inout");
  });

  it("names the open task over whatever screen is behind it (#173)", async () => {
    expect(await titleFor({ tarefa: "in-10", visao: "alertas" })).toBe("Plano de mídia (IN-10) · Inout");
    expect(await titleFor({ tarefa: "IN-99", cliente: "loja-vento-sul" })).toBe("IN-99 · Inout");
    auth.session = null;
    expect(await titleFor({ tarefa: "IN-10", visao: "tarefas" })).toBe("Tarefas · Inout");
  });

  it("sem sessão, usa o título padrão", async () => {
    auth.session = null;
    expect(await titleFor({ cliente: "loja-vento-sul" })).toBe("Cliente · Inout");
  });
});
