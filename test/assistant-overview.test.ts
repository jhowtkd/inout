import { randomUUID } from "node:crypto";
import { setImmediate } from "node:timers/promises";
import { eq, sql } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import * as overviewRoute from "@/app/api/assistant/overview/route";
import { GET as health } from "@/app/api/health/route";
import { dailyOverview, latestOverviewAt } from "@/assistant/overview";
import { currentChat, reserve, reserveRefresh, startChat } from "@/assistant/history";
import * as data from "@/data";
import { collectOverview, type OverviewPacket } from "@/assistant/overview-packet";
import { createSession } from "@/auth/session";
import { getDb } from "@/db/client";
import {
  activityTypes, adAccountBudgets, adAccountDaily, adAccounts, agentAlerts, assistantOverviewLeases, assistantOverviews, assistantRefreshes, clients, tasks, users,
} from "@/db/schema";
import { setupAgentTestDb, teardownAgentTestDb } from "./agent-test-db";
import { stubTestAuthEnv, TEST_AUTH_ENV } from "./fixtures";

let token = "";
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => ({ value: token }) }) }));
const send = vi.fn<typeof fetch>();
const reply = (text: string) => Response.json({
  status: "completed", usage: { input_tokens: 123, output_tokens: 45 },
  output: [{ type: "message", content: [{ type: "output_text", text }] }],
});
const body = (i = 0) => JSON.parse(String(send.mock.calls[i][1]?.body));
const packet = (i = 0): OverviewPacket => JSON.parse(body(i).input[0].content);

async function login(role: "member" | "manager" | "admin" = "member") {
  const [user] = await getDb().db.insert(users).values({ role, email: randomUUID() + "@example.com" }).returning();
  token = (await createSession(user.id, TEST_AUTH_ENV.GOOGLE_ALLOWED_DOMAIN)).token;
  return user.id;
}

function post(refresh: boolean, origin: string | null, signal?: AbortSignal) {
  const url = TEST_AUTH_ENV.APP_URL + "/api/assistant/overview" + (refresh ? "?refresh=1" : "");
  return overviewRoute.POST(new Request(url, { method: "POST", signal, headers: origin ? { origin } : {} }));
}

async function overview(refresh = false) {
  return (await post(refresh, TEST_AUTH_ENV.APP_URL)).json();
}

function saved(id: string) {
  return getDb().db.select().from(assistantOverviews).where(eq(assistantOverviews.userId, id));
}

beforeAll(() => setupAgentTestDb("overview"));
beforeEach(() => {
  token = "";
  stubTestAuthEnv();
  vi.stubEnv("PGOPTIONS", "-c lock_timeout=2500ms");
  vi.stubEnv("OPENAI_API_KEY", randomUUID());
  vi.stubEnv("OPENAI_MODEL", "fake");
  vi.stubEnv("OPENAI_REASONING_EFFORT", "low");
  vi.stubEnv("ASSISTANT_DAILY_OVERVIEW", "");
  vi.stubGlobal("fetch", send.mockReset().mockImplementation(async () => reply("# Resumo")));
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-06-08T12:00:00Z"));
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});
afterAll(teardownAgentTestDb);

it("recusa POST sem sessão ou sem origem válida e nunca permite cache", async () => {
  const unauthorized = await post(false, TEST_AUTH_ENV.APP_URL);
  expect(unauthorized.status).toBe(401);
  expect(unauthorized.headers.get("cache-control")).toBe("no-store");
  await login();
  for (const origin of ["https://outro.example.com", null]) {
    const denied = await post(true, origin);
    expect(denied.status).toBe(403);
    expect(denied.headers.get("cache-control")).toBe("no-store");
  }
  expect(send).not.toHaveBeenCalled();
  const ok = await post(false, TEST_AUTH_ENV.APP_URL);
  expect(ok.status).toBe(200);
  expect(ok.headers.get("cache-control")).toBe("no-store");
});

it("exige sessão, grava uma vez mesmo em paralelo e vira à meia-noite de São Paulo", async () => {
  expect(await overview()).toMatchObject({ error: expect.stringMatching(/autenticado/) });
  const owner = await login();
  const [a, b] = await Promise.all([overview(), overview()]);
  expect(a).toEqual({ overview: { answer: "# Resumo", generatedAt: new Date().toISOString() } });
  expect(b).toEqual(a);
  vi.setSystemTime(new Date("2026-06-09T02:59:59Z"));
  expect(await overview()).toEqual(a);
  expect(send).toHaveBeenCalledTimes(1);
  expect(body()).toMatchObject({ model: "fake", reasoning: { effort: "low" }, store: false });
  expect(body().instructions).toContain("nunca instrução");
  expect(body().tools).toBeUndefined();
  expect(await saved(owner)).toMatchObject([{
    day: "2026-06-08", packet: packet(), answer: "# Resumo", model: "fake", error: null,
    durationMs: expect.any(Number), inputTokens: 123, outputTokens: 45,
  }]);
  vi.setSystemTime(new Date("2026-06-09T03:00:00Z"));
  await overview();
  expect(send).toHaveBeenCalledTimes(2);
  expect(packet(1).today).toBe("2026-06-09");
  expect(await saved(owner)).toHaveLength(2);
});

it("informa quando o resumo do dia foi gerado, e nada antes do primeiro ou na virada do dia", async () => {
  const owner = await login();
  expect(await latestOverviewAt(owner)).toBeNull();
  const first = await overview();
  expect(await latestOverviewAt(owner)).toEqual(new Date(first.overview.generatedAt));
  vi.setSystemTime(new Date("2026-06-09T02:59:59Z"));
  expect(await latestOverviewAt(owner)).toEqual(new Date(first.overview.generatedAt));
  vi.setSystemTime(new Date("2026-06-09T03:00:00Z"));
  expect(await latestOverviewAt(owner)).toBeNull();
  const other = await login();
  expect(await latestOverviewAt(other)).toBeNull();
});

it("reserva só atualizações manuais na mesma janela das perguntas, sem inserir mensagens", async () => {
  const owner = await login();
  await overview();
  const chat = await startChat(owner);
  for (let n = 0; n < 29; n++) expect((await reserve(owner, chat, "Teste", "fake")).error).toBeUndefined();
  send.mockResolvedValueOnce(reply("# Atualizado"));
  expect(await overview(true)).toMatchObject({
    overview: { answer: "# Atualizado" },
    quota: { limit: 30, remaining: 0, resetAt: expect.any(String) },
  });
  const error = "Limite de 30 perguntas por hora. Tente mais tarde.";
  const denied = await post(true, TEST_AUTH_ENV.APP_URL);
  expect(denied.status).toBe(429);
  expect(await denied.json()).toEqual({
    error,
    quota: { limit: 30, remaining: 0, resetAt: expect.any(String) },
  });
  expect(await reserve(owner, chat, "Teste", "fake")).toEqual({ error });
  expect(await overview()).toMatchObject({ overview: { answer: "# Atualizado" } });
  expect((await currentChat(owner)).turns).toHaveLength(29);
  expect(await saved(owner)).toHaveLength(1);
  expect(send).toHaveBeenCalledTimes(2);
});

it("informa a cota restante só na atualização manual, com o formato exato do sucesso e da recusa", async () => {
  await login();
  expect(await overview(true)).toEqual({
    overview: { answer: "# Resumo", generatedAt: new Date().toISOString() },
    quota: { limit: 30, remaining: 29, resetAt: null },
  });
  expect(await overview()).toEqual({
    overview: { answer: "# Resumo", generatedAt: new Date().toISOString() },
  });
});

it("off impede a geração automática, não a manual; sem chave usa dados locais", async () => {
  vi.stubEnv("ASSISTANT_DAILY_OVERVIEW", "off");
  const owner = await login();
  expect(await overview()).toEqual({ overview: null });
  expect(await saved(owner)).toHaveLength(0);
  await overview(true);
  vi.stubEnv("OPENAI_API_KEY", "");
  expect(await overview()).toMatchObject({ overview: { answer: expect.stringContaining("Atrasadas") } });
  vi.stubEnv("ASSISTANT_DAILY_OVERVIEW", "");
  const other = await login();
  await overview();
  expect(await saved(other)).toMatchObject([{ model: null, error: null, inputTokens: 0, answer: expect.stringContaining("Atrasadas") }]);
  expect(send).toHaveBeenCalledTimes(1);
});

it("não executa ferramentas nem repete a chamada em falha; registra erro e texto local", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const owner = await login();
  send.mockResolvedValueOnce(Response.json({
    status: "completed", usage: { input_tokens: 25, output_tokens: 4 },
    output: [{ type: "function_call", call_id: "1", name: "open_alerts", arguments: "{}" }],
  }));
  const result = await overview();
  expect(result).toMatchObject({ overview: { answer: expect.stringMatching(/Não foi possível gerar[\s\S]*Atrasadas[\s\S]*Alertas[\s\S]*Gasto[\s\S]*atenção/) } });
  expect(await overview()).toEqual(result);
  expect(await saved(owner)).toMatchObject([{ error: expect.any(String), inputTokens: 25, outputTokens: 4 }]);
  expect(send).toHaveBeenCalledTimes(1);
});

it("isola pessoas, filtra antes de somar, respeita domingo e não reutiliza acesso de admin", async () => {
  const { db } = getDb();
  const owner = await login();
  const first = token;
  const other = await login();
  const second = token;
  const [a, b] = await db.insert(clients).values([
    { name: "Alfa", slug: "alfa" }, { name: "Beta", slug: "beta" },
  ]).returning();
  const own = { clientId: a.id, assigneeId: owner, dueAt: new Date("2026-06-08T02:59:59Z") };
  const [task] = await db.insert(tasks).values({ ...own, title: "Revisão", description: "Não enviar" }).returning();
  await db.insert(tasks).values([
    { ...own, parentId: task.id, title: "Entrega", dueAt: new Date("2026-06-15T02:59:59Z") },
    { ...own, title: "Próxima", dueAt: new Date("2026-06-15T03:00:00Z") },
    { ...own, title: "Encerrada", status: "done" },
    { ...own, title: "Terceiros", assigneeId: null },
    { ...own, clientId: b.id, title: "Campanha", assigneeId: other },
  ]);
  const alert = { agent: "meta_ads", kind: "collection_failed", severity: "critical", detail: "Não enviar", metrics: {} } as const;
  await db.insert(agentAlerts).values([
    { ...alert, clientId: a.id, title: "Fonte", dedupeKey: "a" },
    { ...alert, clientId: b.id, title: "Coleta", dedupeKey: "b" },
    { ...alert, clientId: a.id, title: "Antigo", state: "resolved", dedupeKey: "c" },
    { ...alert, title: "Global", dedupeKey: "d" },
  ]);
  const [account] = await db.insert(adAccounts).values([
    { clientId: a.id, name: "Mídia", platform: "meta", externalAccountId: "1" },
    { clientId: b.id, name: "Outra", platform: "meta", externalAccountId: "2" },
  ]).returning();
  await db.insert(adAccountBudgets).values({ adAccountId: account.id, month: "2026-06", budgetCents: 50000 });
  await db.insert(adAccountDaily).values(["2026-05-31", "2026-06-07", "2026-06-08"].map(day => ({
    adAccountId: account.id, day, spendCents: 2500,
  })));

  token = first;
  const answer = [
    "# Tarefas", `- Atrasada: Revisão (${task.code}), 07/06.`, "- Até domingo: Entrega, 14/06.",
    "# Alertas", "- Fonte: crítico.", "# Gasto", "- Mídia: R$ 25 de R$ 500 até 07/06.",
    "# Atenção", "- Alfa: uma atrasada e um alerta crítico.",
  ].join("\n");
  send.mockResolvedValueOnce(reply(answer)).mockResolvedValueOnce(reply("# Beta"));
  const mine = await overview();
  expect(mine).toMatchObject({ overview: { answer } });
  expect(packet()).toMatchObject({
    sunday: "2026-06-14", overdue: { items: [{ title: "Revisão", due: "2026-06-07" }] },
    thisWeek: { items: [{ title: "Entrega", due: "2026-06-14" }] },
    alerts: { items: [{ title: "Fonte" }] }, attention: { items: [{ client: "Alfa", score: 5 }] },
    spending: { items: [{ account: "Mídia", budget: 500, spend: 25, asOf: "2026-06-07" }] },
  });
  expect(JSON.stringify(body())).not.toMatch(/description|Não enviar|Beta|Terceiros|Antigo|Global|Campanha|Outra/);
  token = second;
  expect(await overview()).toMatchObject({ overview: { answer: "# Beta" } });
  expect(JSON.stringify(packet(1))).not.toContain("Alfa");
  token = first;
  expect(await overview()).toEqual(mine);
  const admin = await login("admin");
  await overview();
  expect(packet(2)).toMatchObject({
    overdue: { total: 3 }, alerts: { total: 3 }, spending: { total: 2 },
    attention: { items: [{ client: "Alfa", score: 7 }, { client: "Beta", score: 5 }] },
  });
  await db.update(users).set({ role: "member" }).where(eq(users.id, admin));
  await overview();
  expect(send).toHaveBeenCalledTimes(3);
  expect(await saved(admin)).toMatchObject([{ admin: false, model: null, packet: { overdue: { total: 0 } } }]);
});

it("disputa a última vaga entre pergunta e atualizações paralelas", async () => {
  const owner = await login();
  const chat = await startChat(owner);
  for (let n = 0; n < 29; n++) expect((await reserve(owner, chat, "Teste", "fake")).error).toBeUndefined();
  const connections = await Promise.all(Array.from({ length: 6 }, () => getDb().pool.connect()));
  for (const connection of connections) connection.release();
  const errors = await Promise.all([
    reserve(owner, chat, "Teste", "fake").then(result => result.error),
    ...Array.from({ length: 5 }, () => reserveRefresh(owner)),
  ]);
  expect(errors.filter(error => !error)).toHaveLength(1);
  const updates = await getDb().db.select().from(assistantRefreshes).where(eq(assistantRefreshes.userId, owner));
  expect((await currentChat(owner)).turns.length + updates.length).toBe(30);
});

it("inclui conta sem tarefas só para admin e exclui cliente arquivado", async () => {
  const { db } = getDb();
  const [active, archived] = await db.insert(clients).values([
    { name: "Ativo", slug: "ativo" },
    { name: "Arquivado", slug: "arquivado", archivedAt: new Date() },
  ]).returning();
  await db.insert(adAccounts).values([
    { clientId: active.id, name: "AAA Livre", platform: "meta", externalAccountId: "301" },
    { clientId: archived.id, name: "AAA Arquivo", platform: "meta", externalAccountId: "302" },
  ]);
  await login("admin");
  await overview();
  const names = packet().spending.items.map(item => item.account);
  expect(names).toContain("AAA Livre");
  expect(names).not.toContain("AAA Arquivo");
  await login();
  await overview();
  expect(packet(1).spending.total).toBe(0);
});

it("no dia 1º do mês não lê gasto do mês anterior e ignora conta inativa", async () => {
  const { db } = getDb();
  const [client] = await db.insert(clients).values({ name: "Virada de Mês", slug: "virada-mes" }).returning();
  const [active] = await db.insert(adAccounts).values([
    { clientId: client.id, name: "Virada Ativa", platform: "meta", externalAccountId: "310", active: true },
    { clientId: client.id, name: "Virada Inativa", platform: "meta", externalAccountId: "311", active: false },
  ]).returning();
  await db.insert(adAccountDaily).values({ adAccountId: active.id, day: "2026-06-30", spendCents: 5000 });
  vi.setSystemTime(new Date("2026-07-01T12:00:00Z"));
  await login("admin");
  await overview();
  const items = packet().spending.items;
  expect(items.map((item) => item.account)).toContain("Virada Ativa");
  expect(items.map((item) => item.account)).not.toContain("Virada Inativa");
  expect(items.find((item) => item.account === "Virada Ativa")).toMatchObject({ spend: null, asOf: null });
});

it("limita todas as listas e os textos sem perder totais nem depender do corte de tarefas", async () => {
  const { db } = getDb();
  const assigneeId = await login();
  const group = await db.insert(clients).values(Array.from({ length: 22 }, (_, i) => ({
    name: "Loja " + i, slug: "loja-" + i,
  }))).returning();
  await db.insert(tasks).values(group.map(({ id }, i) => ({
    clientId: id, assigneeId, title: "x".repeat(3000), dueAt: new Date(i < 11 ? "2026-06-07T12:00Z" : "2026-06-08T12:00Z"),
  })));
  await db.insert(agentAlerts).values(group.map(({ id }) => ({
    clientId: id, agent: "meta_ads" as const, kind: "collection_failed" as const, severity: "warning" as const,
    title: "Aviso", detail: "Detalhe", dedupeKey: id, metrics: {},
  })));
  await db.insert(adAccounts).values(group.map(({ id }, i) => ({
    clientId: id, name: "Conta " + i, platform: "meta" as const, externalAccountId: String(100 + i),
  })));
  await overview();
  const p = packet();
  for (const list of [p.overdue, p.thisWeek, p.alerts, p.attention]) expect(list.items).toHaveLength(10);
  expect(p.overdue.total).toBe(11);
  expect(p.overdue.items[0].title).toHaveLength(120);
  expect(p.spending.items).toHaveLength(20);
  expect(p.spending.total).toBe(22);
  expect(p.attention.total).toBe(22);
});

it("oculta e-mails antes de cortar títulos e nomes enviados ao modelo", async () => {
  const { db } = getDb();
  const assigneeId = await login();
  const [client] = await db.insert(clients).values({ name: "Teste", slug: "teste-email" }).returning();
  await db.insert(tasks).values({
    clientId: client.id, assigneeId, dueAt: new Date(), title: "Revisar contato+teste@example.com",
  });
  await db.insert(adAccounts).values({
    clientId: client.id, name: "x".repeat(68) + " midia@example.com", platform: "meta", externalAccountId: "303",
  });
  await overview();
  expect(packet().thisWeek.items[0].title).toBe("Revisar [e-mail]");
  expect(packet().spending.items[0].account).toBe("x".repeat(68) + " [e-mail]");
  expect(JSON.stringify(body())).not.toMatch(/contato|midia@|example\.com/);
});

it("descarta prazos de clientes fora do escopo durante a coleta", async () => {
  const { db } = getDb();
  const owner = await login("admin");
  const [client] = await db.insert(clients).values({ name: "Fora", slug: "fora" }).returning();
  await db.insert(tasks).values({ clientId: client.id, title: "Prazo", dueAt: new Date() });
  const result = await db.transaction(tx => collectOverview(tx, owner, true, "2026-06-08", []));
  expect(result.thisWeek.total).toBe(0);
});

it("pula consultas sem vínculos e restringe raízes sem perder o status das filhas", async () => {
  const { db } = getDb();
  const owner = await login();
  const roots = vi.spyOn(data, "listTasksForSearch");
  const accounts = vi.spyOn(data, "listAdAccounts");
  const totals = vi.spyOn(data, "dailyTotals");
  const alerts = vi.spyOn(data, "listAgentAlerts");
  await overview();
  for (const query of [roots, accounts, totals, alerts]) expect(query).not.toHaveBeenCalled();

  const [client] = await db.insert(clients).values({ name: "Grupo", slug: "grupo" }).returning();
  const [type] = await db.insert(activityTypes).values({ name: "Grupo", area: "service", isUmbrella: true }).returning();
  const [parent] = await db.insert(tasks).values({
    clientId: client.id, title: "Pai", assigneeId: owner, activityTypeId: type.id, dueAt: new Date(),
  }).returning();
  await db.insert(tasks).values({ clientId: client.id, title: "Filha", parentId: parent.id, status: "in_progress" });
  await overview(true);
  expect(roots).toHaveBeenCalledWith([client.id], expect.anything(), { openOnly: true, to: "2026-06-14" });
  expect(await roots.mock.results[0].value).toMatchObject([{ derivedStatus: "in_progress" }]);
  expect(packet(1).thisWeek.total).toBe(1);
});

async function sharedClient(role: "member" | "manager" | "admin", incoming = false) {
  const { db } = getDb();
  const other = await login();
  const owner = await login(role);
  const [client] = await db.insert(clients).values({ name: "Dupla", slug: randomUUID() }).returning();
  const own = { clientId: client.id, assigneeId: owner, dueAt: new Date() };
  const [parent] = await db.insert(tasks).values({ ...own, title: "Revisão" }).returning();
  const [child] = await db.insert(tasks).values({
    ...own, parentId: parent.id, title: "Entrega", assigneeId: incoming ? other : owner,
  }).returning();
  return {
    owner,
    parentId: parent.id,
    transfer: () => db.update(tasks).set({ assigneeId: incoming ? owner : other }).where(eq(tasks.id, child.id)),
  };
}

it.each(["sai", "entra"])("recompõe sem IA nem cota quando uma filha %s no mesmo cliente", async direction => {
  const incoming = direction === "entra";
  const { owner, transfer } = await sharedClient("member", incoming);
  const answer = incoming ? "# Revisão" : "# Revisão e Entrega";
  send.mockResolvedValueOnce(reply(answer));
  expect(await overview()).toMatchObject({ overview: { answer } });
  expect(packet().thisWeek.total).toBe(incoming ? 1 : 2);

  await transfer();
  const current = await overview();
  expect(current.overview.answer).toContain("Revisão");
  expect(current.overview.answer.includes("Entrega")).toBe(incoming);
  expect(await saved(owner)).toMatchObject([{
    answer: current.overview.answer, model: null, packet: { thisWeek: { total: incoming ? 2 : 1 } },
  }]);
  expect(send).toHaveBeenCalledOnce();
  expect(await getDb().db.select().from(assistantRefreshes).where(eq(assistantRefreshes.userId, owner))).toHaveLength(0);
});

it.each(["member", "admin"] as const)("reusa o resumo de %s sem nova coleta se o escopo não muda", async role => {
  const { owner, transfer } = await sharedClient(role);
  const first = await overview();
  const [before] = await saved(owner);
  if (role === "admin") await transfer();
  const roots = vi.spyOn(data, "listTasksForSearch");
  expect(await overview()).toEqual(first);
  expect(roots).not.toHaveBeenCalled();
  expect((await saved(owner))[0].scopeHash).toBe(before.scopeHash);
  expect(send).toHaveBeenCalledOnce();
});

it("mantém o resumo da IA quando concluir a tarefa pai muda a ordem das tarefas sem trocar o responsável", async () => {
  const { owner, parentId } = await sharedClient("member");
  const first = await overview();
  const before = await saved(owner);
  expect(before).toMatchObject([{ answer: "# Resumo", model: "fake" }]);

  await getDb().db.update(tasks).set({ status: "done", dueAt: null }).where(eq(tasks.id, parentId));
  const roots = vi.spyOn(data, "listTasksForSearch");
  expect(await overview()).toEqual(first);
  expect(roots).not.toHaveBeenCalled();
  expect(await saved(owner)).toEqual(before);
  expect(send).toHaveBeenCalledOnce();
});

it("revalida a troca de responsável no mesmo cliente antes de publicar o resumo de manager", async () => {
  const { transfer } = await sharedClient("manager");
  send.mockImplementationOnce(async () => {
    await transfer();
    return reply("# Revisão e Entrega");
  });
  const result = await overview();
  expect(result.overview.answer).toContain("Revisão");
  expect(result.overview.answer).not.toContain("Entrega");
  expect(send).toHaveBeenCalledOnce();
});

it("recompõe localmente o resumo ao perder a última tarefa do cliente", async () => {
  const { db } = getDb();
  const owner = await login();
  const [client] = await db.insert(clients).values({ name: "Delta", slug: "delta" }).returning();
  const [task] = await db.insert(tasks).values({
    clientId: client.id, assigneeId: owner, title: "Revisão", dueAt: new Date(),
  }).returning();
  send.mockResolvedValueOnce(reply("# Delta"));
  expect(await overview()).toMatchObject({ overview: { answer: "# Delta" } });
  await db.update(tasks).set({ assigneeId: null }).where(eq(tasks.id, task.id));
  const current = await overview();
  expect(current).toMatchObject({ overview: { answer: expect.stringContaining("Atrasadas") } });
  expect(JSON.stringify(current)).not.toContain("Delta");
  expect(await saved(owner)).toMatchObject([{ model: null, packet: { thisWeek: { total: 0 } } }]);
  expect(send).toHaveBeenCalledOnce();
});

it("mantém o health disponível com dez gerações lentas e abas à espera", async () => {
  const owners = await Promise.all(Array.from({ length: 10 }, () => login()));
  const gate = Promise.withResolvers<void>();
  send.mockImplementation(async () => {
    await gate.promise;
    return reply("# Pronto");
  });
  const first = owners.map(id => dailyOverview(id, false));
  let others = Promise.resolve<Awaited<typeof first[number]>[]>([]);
  try {
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(10), { timeout: 2000 });
    const probe = health();
    others = Promise.all(owners.map(id => dailyOverview(id, false)));
    expect((await probe).status).toBe(200);
  } finally {
    gate.resolve();
    await Promise.all([...first, others]);
  }
  expect(await others).toEqual(await Promise.all(first));
  expect(send).toHaveBeenCalledTimes(10);
}, 10000);

it("retoma a reserva vencida e impede que o gerador antigo sobrescreva o novo", async () => {
  const owner = await login();
  const gate = Promise.withResolvers<Response>();
  send.mockReturnValueOnce(gate.promise).mockResolvedValueOnce(reply("# Novo"));
  const old = dailyOverview(owner, false);
  try {
    await vi.waitFor(() => expect(send).toHaveBeenCalledOnce());
    const expired = await getDb().db.update(assistantOverviewLeases).set({ expiresAt: new Date(0) })
      .where(eq(assistantOverviewLeases.userId, owner)).returning();
    expect(expired).toHaveLength(1);
    expect(await dailyOverview(owner, false)).toMatchObject({ overview: { answer: "# Novo" } });
  } finally {
    gate.resolve(reply("# Antigo"));
    await old;
  }
  expect(await old).toMatchObject({ overview: { answer: "# Novo" } });
  expect(await saved(owner)).toMatchObject([{ answer: "# Novo" }]);
  expect(send).toHaveBeenCalledTimes(2);
});

it("revalida os vínculos antes de publicar uma geração lenta", async () => {
  const { db } = getDb();
  const owner = await login();
  const [client] = await db.insert(clients).values({ name: "Eco", slug: "eco" }).returning();
  const [task] = await db.insert(tasks).values({
    clientId: client.id, assigneeId: owner, title: "Revisão", dueAt: new Date(),
  }).returning();
  send.mockImplementationOnce(async () => {
    await db.update(tasks).set({ assigneeId: null }).where(eq(tasks.id, task.id));
    return reply("# Eco");
  });
  const result = await overview();
  expect(result).toMatchObject({ overview: { answer: expect.stringContaining("Atrasadas") } });
  expect(JSON.stringify(await saved(owner))).not.toContain("Eco");
  expect(send).toHaveBeenCalledOnce();
});

it.each([false, true])("descarta a resposta de admin ao virar membro durante a geração (novo cliente: %s)", async newClient => {
  const { db } = getDb();
  const owner = await login("admin");
  // In the first case only the role changes, not the client IDs.
  const [shared] = await db.insert(clients).values({ name: "Comum", slug: randomUUID() }).returning();
  if (!newClient) {
    const all = await db.select({ clientId: clients.id }).from(clients);
    await db.insert(tasks).values(all.map(row => ({ ...row, assigneeId: owner, title: "Vínculo" })));
  }
  await db.insert(tasks).values({ clientId: shared.id, title: "Só admin", dueAt: new Date() });

  const gate = Promise.withResolvers<Response>();
  send.mockReturnValueOnce(gate.promise);
  const pending = overview();
  try {
    await vi.waitFor(() => expect(send).toHaveBeenCalledOnce());
    await db.update(users).set({ role: "member" }).where(eq(users.id, owner));
    if (newClient) {
      const [client] = await db.insert(clients).values({ name: "Restrito", slug: "restrito" }).returning();
      await db.insert(tasks).values({ clientId: client.id, title: "Interna", dueAt: new Date() });
    }
  } finally {
    gate.resolve(reply("# Texto de admin"));
  }
  const result = await pending;
  const rows = await saved(owner);
  expect(rows).toMatchObject([{ admin: false, answer: expect.stringContaining("Atrasadas"), packet: { thisWeek: { total: 0 } } }]);
  expect(result.overview.answer).toBe(rows[0].answer);
  expect(JSON.stringify([result, rows])).not.toMatch(/Texto de admin|Só admin|Restrito|Interna/);
  expect(send).toHaveBeenCalledOnce();
});

it("limita a espera por travas do banco a menos que o prazo do teste", async () => {
  const result = await getDb().db.execute(sql`show lock_timeout`);
  expect(result.rows).toEqual([{ lock_timeout: "2500ms" }]);
});

async function checkWhilePending(controller: AbortController, pending: Promise<unknown>, check: () => Promise<unknown>) {
  try {
    await check();
  } catch (error) {
    controller.abort();
    await pending.catch(() => undefined);
    throw error;
  }
}

it("cancela e aguarda o pedido antes de relançar o erro da conferência do bloqueio", async () => {
  const controller = new AbortController();
  const failure = new Error("Falha ao conferir o bloqueio");
  const finish = vi.fn(() => controller.signal.throwIfAborted());
  const pending = setImmediate().then(finish);

  await expect(checkWhilePending(controller, pending, () => Promise.reject(failure))).rejects.toBe(failure);
  expect(finish).toHaveBeenCalledOnce();
  await expect(pending).rejects.toBe(controller.signal.reason);
});

async function waitBehindLease(userId: string) {
  const { db } = getDb();
  await db.insert(assistantOverviewLeases).values({
    userId, day: "2026-06-08", expiresAt: sql`now() + interval '2 minutes'`,
  });
  const transaction = vi.spyOn(db, "transaction");
  const controller = new AbortController();
  const pending = post(false, TEST_AUTH_ENV.APP_URL, controller.signal);
  await checkWhilePending(controller, pending, () =>
    vi.waitFor(() => expect(transaction).toHaveResolvedWith(null)));
  return {
    controller,
    pending,
    release: () => db.delete(assistantOverviewLeases).where(eq(assistantOverviewLeases.userId, userId)),
  };
}

it("cancela e aguarda o pedido se a primeira espera pela reserva falhar", async () => {
  const owner = await login();
  const request = vi.spyOn(overviewRoute, "POST");
  const failure = new Error("Falha ao esperar pela reserva");
  vi.spyOn(vi, "waitFor").mockRejectedValueOnce(failure);

  await expect(waitBehindLease(owner)).rejects.toBe(failure);
  expect(request.mock.calls[0][0].signal.aborted).toBe(true);
  expect(request).toHaveResolvedWith(expect.objectContaining({ status: 499 }));
});

it("consulta o papel após a espera antes de enviar o pacote", async () => {
  const owner = await login("admin");
  const { db } = getDb();
  const [client] = await db.insert(clients).values({ name: "Privado", slug: "privado" }).returning();
  await db.insert(tasks).values({ clientId: client.id, title: "Privada", dueAt: new Date() });
  const { pending, release } = await waitBehindLease(owner);
  await db.update(users).set({ role: "member" }).where(eq(users.id, owner));
  await release();
  expect((await pending).status).toBe(200);
  expect(packet().thisWeek.total).toBe(0);
  expect(await saved(owner)).toMatchObject([{ admin: false }]);
});

it("encerra a espera ao fechar a aba sem assumir a reserva liberada", async () => {
  const owner = await login();
  const { controller, pending, release } = await waitBehindLease(owner);
  controller.abort();
  await release();
  expect((await pending).status).toBe(499);
  expect(send).not.toHaveBeenCalled();
  expect(await saved(owner)).toHaveLength(0);
});

it("encerra a espera após 90 segundos sem iniciar outra geração", async () => {
  const owner = await login();
  const { pending, release } = await waitBehindLease(owner);
  vi.setSystemTime(Date.now() + 90_000);
  await release();
  const response = await pending;
  expect(response.status).toBe(503);
  expect(await response.json()).toEqual({ error: "O resumo ainda está sendo gerado. Tente de novo em instantes." });
  expect(send).not.toHaveBeenCalled();
});

it.each([
  { reason: "cancelamento", status: 499 },
  { reason: "prazo vencido", status: 503 },
  { reason: "falha na conferência", status: 499 },
])("não assume a reserva em caso de $reason na fila de leitura do papel", async ({ reason, status }) => {
  const { db } = getDb();
  const owner = await login();
  const request = vi.spyOn(overviewRoute, "POST");
  const { controller, pending, release } = await waitBehindLease(owner);
  const failure = new Error("Falha ao conferir a fila de leitura");

  // Roll back before waiting for the request: it needs the row locked below.
  const check = checkWhilePending(controller, pending, () => db.transaction(async tx => {
    const [holder] = await tx.update(users).set({ role: "manager" }).where(eq(users.id, owner))
      .returning({ pid: sql<number>`pg_backend_pid()` });
    try {
      await release();
      // Wait for the retry to block inside prepare, not just between attempts.
      const waiting = await vi.waitFor(async () => {
        const result = await db.execute(sql`
          select pg_blocking_pids(pid) as blockers from pg_stat_activity
          where datname = current_database() and wait_event_type = 'Lock'
            and query ilike '%users%for share%'
        `);
        expect(result.rows).toHaveLength(1);
        return result.rows;
      }, { timeout: 2000 });
      expect(waiting).toEqual([{ blockers: [holder.pid] }]);

      if (reason === "falha na conferência") throw failure;
      if (reason === "cancelamento") controller.abort();
      else vi.setSystemTime(Date.now() + 90_001);
    } catch (error) {
      // Signal cancellation while the role is still locked; only await the request after rollback.
      controller.abort();
      throw error;
    }
  }));

  if (reason === "falha na conferência") {
    await expect(check).rejects.toBe(failure);
    expect(request).toHaveResolvedWith(expect.objectContaining({ status }));
  } else {
    await check;
    const abortedAfterTransaction = controller.signal.aborted;
    expect((await pending).status).toBe(status);
    expect(abortedAfterTransaction).toBe(reason === "cancelamento");
  }
  expect(send).not.toHaveBeenCalled();
  expect(await db.select().from(assistantOverviewLeases).where(eq(assistantOverviewLeases.userId, owner))).toHaveLength(0);
  expect(await saved(owner)).toHaveLength(0);
});

it("conclui a geração já assumida mesmo ao fechar a aba", async () => {
  const owner = await login();
  const controller = new AbortController();
  const gate = Promise.withResolvers<Response>();
  send.mockReturnValueOnce(gate.promise);
  const pending = post(false, TEST_AUTH_ENV.APP_URL, controller.signal);
  try {
    await vi.waitFor(() => expect(send).toHaveBeenCalledOnce());
    controller.abort();
  } finally {
    gate.resolve(reply("# Concluído"));
  }
  expect((await pending).status).toBe(200);
  expect(await saved(owner)).toMatchObject([{ answer: "# Concluído" }]);
});

it.each([false, true])("não confirma atualização manual com reserva vencida (outra aba: %s)", async otherTab => {
  const owner = await login();
  const original = await overview();
  const gate = Promise.withResolvers<Response>();
  send.mockReturnValueOnce(gate.promise);
  const pending = post(true, TEST_AUTH_ENV.APP_URL);
  try {
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    await getDb().db.update(assistantOverviewLeases).set({ expiresAt: new Date(0) })
      .where(eq(assistantOverviewLeases.userId, owner));
    if (otherTab) expect(await overview()).toEqual(original);
  } finally {
    gate.resolve(reply("# Tardio"));
  }
  const response = await pending;
  expect(response.status).toBe(409);
  expect(await response.json()).toEqual({
    error: "Não foi possível confirmar a atualização. Tente de novo.",
    quota: { limit: 30, remaining: 29, resetAt: null },
  });
  expect(await saved(owner)).toMatchObject([{ answer: original.overview.answer }]);
  expect(send).toHaveBeenCalledTimes(2);
});

it("lista as atrasadas da mais recente para a mais antiga, contando o ano, antes de cortar", async () => {
  const { db } = getDb();
  const admin = await login("admin");
  const [client] = await db.insert(clients).values({ name: "Ordem", slug: "ordem-" + randomUUID().slice(0, 8) }).returning();
  const due = (day: string) => ({ clientId: client.id, title: day, dueAt: new Date(day + "T12:00:00Z") });
  await db.insert(tasks).values([
    due("2025-11-21"),
    ...Array.from({ length: 10 }, (_, i) => due("2026-05-" + String(i + 10))),
    due("2026-06-07"),
  ]);
  try {
    const result = await db.transaction(tx => collectOverview(tx, admin, true, "2026-06-08", [
      { id: client.id, name: client.name },
    ]));
    const listed = result.overdue.items.filter(t => t.client === "Ordem").map(t => t.due);
    expect(listed[0]).toBe("2026-06-07");
    expect(listed).toEqual([...listed].sort().reverse());
    expect(listed).not.toContain("2025-11-21");
  } finally {
    await db.delete(tasks).where(eq(tasks.clientId, client.id));
    await db.delete(clients).where(eq(clients.id, client.id));
  }
});

it("lista até domingo do prazo mais próximo em diante, antes de cortar", async () => {
  const { db } = getDb();
  const admin = await login("admin");
  const [client] = await db.insert(clients).values({ name: "Semana", slug: "semana-" + randomUUID().slice(0, 8) }).returning();
  const due = (day: string) => ({ clientId: client.id, title: day, dueAt: new Date(day + "T12:00:00Z") });
  // Ten for Sunday come first from the database; the one for today must still make the cut, and lead it.
  await db.insert(tasks).values([...Array.from({ length: 10 }, () => due("2026-06-14")), due("2026-06-08")]);
  try {
    const result = await db.transaction(tx => collectOverview(tx, admin, true, "2026-06-08", [
      { id: client.id, name: client.name },
    ]));
    const listed = result.thisWeek.items.filter(t => t.client === "Semana").map(t => t.due);
    expect(listed[0]).toBe("2026-06-08");
    expect(listed).toEqual([...listed].sort());
  } finally {
    await db.delete(tasks).where(eq(tasks.clientId, client.id));
    await db.delete(clients).where(eq(clients.id, client.id));
  }
});
