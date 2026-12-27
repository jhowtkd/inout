import { eq } from "drizzle-orm";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { toolOutput } from "@/assistant/tools";
import { getDb } from "@/db/client";
import {
  activityTypes, adAccountBudgets, adAccountDaily, adAccounts, agentAlerts, clients, taskEvents, tasks, users, workstreams,
} from "@/db/schema";
import { setupAgentTestDb, teardownAgentTestDb } from "./agent-test-db";

const ctx = { userId: "", today: "2026-06-08" };
let taskId: string;
async function call(name: string, args: object = {}) {
  return JSON.parse(await toolOutput(name, JSON.stringify(args), ctx));
}

beforeAll(async () => {
  await setupAgentTestDb("tools");
  const { db } = getDb();
  const [user] = await db.insert(users).values({ name: "Pessoa Um", email: "um@example.com" }).returning();
  ctx.userId = user.id;
  const [ana, mariana, anaLuz] = await db.insert(users).values([
    { name: "Ana", email: "ana@example.com" },
    { name: "Mariana Rosa", email: "mariana@example.com" },
    { name: "Ana Luz", email: "luz@example.com" },
  ]).returning();
  const [{ id: clientId }] = await db.insert(clients).values({ name: "Cliente Álfa", slug: "alfa" }).returning();
  const [front] = await db.insert(workstreams).values({ name: "Criação", clientId }).returning();
  const [task] = await db.insert(tasks).values({
    clientId, workstreamId: front.id, title: "Revisão", description: "x".repeat(5000), priority: "urgent",
    assigneeId: user.id, status: "todo", dueAt: new Date("2026-06-08T02:59:00Z"),
  }).returning();
  taskId = task.id;
  const [type] = await db.insert(activityTypes).values({
    name: "Grupo fictício", area: "creative", isUmbrella: true,
  }).returning();
  const [group] = await db.insert(tasks).values({
    clientId, title: "Grupo", activityTypeId: type.id, status: "done",
  }).returning();
  const [delivery] = await db.insert(tasks).values({
    clientId, parentId: group.id, title: "Entrega", activityTypeId: type.id, status: "done",
  }).returning();
  await db.insert(tasks).values([
    { clientId, parentId: delivery.id, title: "Etapa", status: "briefing" },
    { clientId, parentId: taskId, title: "Filha", dueAt: new Date("2026-06-08T03:00:00Z") },
    { clientId, title: "Feita", status: "done", dueAt: task.dueAt, assigneeId: user.id },
    { clientId, title: "Sem responsável", dueAt: task.dueAt },
    { clientId, title: "Texto", assigneeId: ana.id },
    { clientId, title: "Vídeo", assigneeId: mariana.id },
    { clientId, title: "Foto", assigneeId: anaLuz.id },
    ...Array.from({ length: 45 }, (_, i) => ({ clientId, title: "Item " + i })),
  ]);
  await db.insert(taskEvents).values({
    taskId, actorType: "user", actorUserId: user.id, kind: "status_changed", from: "briefing", to: "todo",
  });
  await db.insert(agentAlerts).values(["open", "resolved"].map((state, i) => ({
    state: state as "open" | "resolved", clientId, title: "Aviso", detail: "Detalhe", dedupeKey: String(i),
    severity: "warning" as const, kind: "collection_failed" as const, metrics: {}, agent: "meta_ads" as const,
  })));
  const [one, two] = await db.insert(adAccounts).values(["1", "2"].map(externalAccountId => ({
    clientId, platform: "meta" as const, externalAccountId, name: "Conta " + externalAccountId,
  }))).returning();
  await db.insert(adAccountBudgets).values({ adAccountId: one.id, month: "2026-06", budgetCents: 50000 });
  await db.insert(adAccountDaily).values([
    { adAccountId: one.id, day: "2026-05-31", spendCents: 9000 },
    { adAccountId: one.id, day: "2026-06-01", spendCents: 150, impressions: 10, clicks: 4, leads: 1 },
    { adAccountId: one.id, day: "2026-06-06", spendCents: 101, impressions: 10, clicks: 3, leads: 2 },
    { adAccountId: two.id, day: "2026-06-07", spendCents: 200, impressions: 10, clicks: 2, leads: 0 },
    { adAccountId: two.id, day: "2026-06-08", spendCents: 9000 },
  ]);
});
afterAll(teardownAgentTestDb);

it("uses the local day, filters children too, and caps without losing the total", async () => {
  expect(await call("today")).toMatchObject({ today: ctx.today, timeZone: "America/Sao_Paulo" });
  expect(await call("search_tasks", {
    client: "CLIENTE ALFA", front: "criacao", status: "todo", assignee: "eu", priority: "urgent",
    from: "2026-06-07", to: "2026-06-07", title: "visao", overdue: true,
  })).toMatchObject({ total: 1, items: [{ id: taskId, due: "2026-06-07", hasChildren: true }] });
  expect((await call("search_tasks", { assignee: "eu", overdue: true })).total).toBe(1);
  expect((await call("search_tasks", { assignee: "Pessoa Um" })).total).toBe(2);
  expect((await call("search_tasks", { from: ctx.today })).items[0].title).toBe("Filha");
  for (const filter of [
    { client: "alfa", front: "Outra" }, { status: "done" }, { priority: "low" }, { assignee: "Pessoa Dois" },
  ]) {
    expect((await call("search_tasks", { title: "Revisão", ...filter })).total).toBe(0);
  }
  expect((await call("search_tasks", { to: "2026-06-06" })).total).toBe(0);
  expect((await call("search_tasks", { openOnly: true })).total).toBe(54);
  const all = await call("search_tasks", { client: "ALFA" });
  expect(all.total).toBe(55);
  expect(all.items).toHaveLength(50);
});

it("orders by deadline: latest miss first for past lists, earliest first otherwise", async () => {
  const late = await call("search_tasks", { overdue: true });
  expect(late.order).toBe("due_desc");
  const dues = late.items.map((t: { due: string }) => t.due);
  expect(dues).toEqual([...dues].sort().reverse());
  expect((await call("search_tasks", { to: "2026-06-07" })).order).toBe("due_desc");

  // Imported work from an older year, to prove the order is by date and not by day and month.
  const { db } = getDb();
  const [{ id: clientId }] = await db.insert(clients).values({ name: "Gama", slug: "gama" }).returning();
  await db.insert(tasks).values([
    { clientId, title: "Sem prazo" },
    { clientId, title: "Novembro de 2025", dueAt: new Date("2025-11-21T12:00:00Z") },
    { clientId, title: "Janeiro de 2026", dueAt: new Date("2026-01-21T12:00:00Z") },
    { clientId, title: "Próxima", dueAt: new Date("2026-06-10T12:00:00Z") },
  ]);
  const titles = (result: { items: { title: string }[] }) => result.items.map(t => t.title);
  try {
    expect(titles(await call("search_tasks", { client: "gama", overdue: true })))
      .toEqual(["Janeiro de 2026", "Novembro de 2025"]);
    const every = await call("search_tasks", { client: "gama" });
    expect(every).toMatchObject({ total: 4, order: "due_asc" });
    expect(titles(every)).toEqual(["Novembro de 2025", "Janeiro de 2026", "Próxima", "Sem prazo"]);
    expect((await call("client_summary", { client: "gama" })).overdue.items.map((t: { title: string }) => t.title))
      .toEqual(["Janeiro de 2026", "Novembro de 2025"]);
  } finally {
    await db.delete(tasks).where(eq(tasks.clientId, clientId));
    await db.delete(clients).where(eq(clients.id, clientId));
  }
});

it("keeps open work inside the cap when years of finished tasks have earlier deadlines", async () => {
  const { db } = getDb();
  const [{ id: clientId }] = await db.insert(clients).values({ name: "Delta", slug: "delta" }).returning();
  await db.insert(tasks).values([
    ...Array.from({ length: 50 }, (_, i) => ({
      clientId, title: "Feita " + i, status: "done" as const, dueAt: new Date("2025-03-01T12:00:00Z"),
    })),
    { clientId, title: "Sem prazo" },
    { clientId, title: "Próxima", dueAt: new Date("2026-06-10T12:00:00Z") },
  ]);
  try {
    const every = await call("search_tasks", { client: "delta" });
    expect(every).toMatchObject({ total: 52, order: "due_asc" });
    expect(every.items.slice(0, 3).map((t: { title: string }) => t.title.split(" ")[0]))
      .toEqual(["Próxima", "Sem", "Feita"]);
    expect(await call("client_summary", { client: "delta" }))
      .toMatchObject({ overdue: { order: "due_desc" }, nextSevenDays: { order: "due_asc", total: 1 } });
  } finally {
    await db.delete(tasks).where(eq(tasks.clientId, clientId));
    await db.delete(clients).where(eq(clients.id, clientId));
  }
});

it("cuts an overdue list only after sorting it, so the latest misses survive the cap", async () => {
  const { db } = getDb();
  const [{ id: clientId }] = await db.insert(clients).values({ name: "Épsilon", slug: "epsilon" }).returning();
  // Same status, deadlines ascending in the database order: the latest miss comes back last.
  await db.insert(tasks).values(Array.from({ length: 51 }, (_, i) => ({
    clientId, title: "Dia " + i, position: i, dueAt: new Date(Date.UTC(2026, 0, 1 + i, 12)),
  })));
  try {
    const late = await call("search_tasks", { client: "epsilon", overdue: true });
    expect(late.total).toBe(51);
    expect(late.items).toHaveLength(50);
    expect(late.items[0].title).toBe("Dia 50");
    expect(late.items.map((t: { title: string }) => t.title)).not.toContain("Dia 0");
  } finally {
    await db.delete(tasks).where(eq(tasks.clientId, clientId));
    await db.delete(clients).where(eq(clients.id, clientId));
  }
});

it.each([
  ["ANA@example.com", "Ana"],
  ["mariana@example.com", "Mariana Rosa"],
  ["Ana", "Ana"],
  ["Mariana", "Mariana Rosa"],
  ["Luz", "Ana Luz"],
])("matches only the intended assignee for %s", async (assignee, name) => {
  expect(await call("search_tasks", { assignee })).toMatchObject({ total: 1, items: [{ assignee: name }] });
});

it("does not match fragments of names or addresses", async () => {
  for (const assignee of ["riana", "ana@exam", "example"]) {
    expect((await call("search_tasks", { assignee })).total).toBe(0);
  }
});

it("derives group status without selecting descriptions at any level", async () => {
  const query = vi.spyOn(getDb().pool, "query");
  try {
    expect(await call("search_tasks", { title: "Grupo", status: "briefing" })).toMatchObject({
      total: 1, items: [{ title: "Grupo", hasChildren: true, status: "briefing" }],
    });
    const sqlText = (q: string | { text: string }) => typeof q === "string" ? q : q.text;
    const statements = query.mock.calls.map(([q]) => sqlText(q));
    const reads = statements.filter(s => s.includes('from "tasks"'));
    expect(reads.length).toBeGreaterThan(0);
    for (const statement of reads) expect(statement).not.toMatch(/description|\*/i);
  } finally {
    query.mockRestore();
  }
});

it("limits description and shows status events with author", async () => {
  const result = await call("task_detail", { id: taskId });
  expect(result.description).toHaveLength(4000);
  expect(result.children.items[0].title).toBe("Filha");
  expect(result.events).toMatchObject([{ actor: "Pessoa Um", to: "todo", at: expect.any(String) }]);
});

it("summarizes and only shows open alerts", async () => {
  expect(await call("client_summary", { client: "alfa" })).toMatchObject({
    counts: { done: 1, todo: 1 }, overdue: { total: 2 }, nextSevenDays: { total: 1 },
    fronts: { items: ["Criação"] }, accounts: { total: 2 }, alerts: { total: 1 },
  });
  expect((await call("open_alerts")).total).toBe(1);
  expect((await call("open_alerts", { client: "alfa" })).total).toBe(1);
  expect((await call("open_alerts", { client: "beta" })).error).toBeTruthy();
});

it("sums cents across accounts through yesterday, with the last observed day and monthly budget", async () => {
  const range = { from: "2026-06-01", to: ctx.today };
  expect(await call("ad_spend", { client: "alfa", ...range })).toMatchObject({
    asOf: "2026-06-07", currency: "BRL", total: { spend: 4.51, impressions: 30, clicks: 9, leads: 3 },
  });
  expect(await call("ad_spend", { account: "1", ...range })).toMatchObject({
    total: { spend: 2.51 }, asOf: "2026-06-06", withoutData: 0,
    accounts: { items: [{ spend: 2.51, budget: 500, asOf: "2026-06-06" }] },
  });
  expect((await call("ad_spend", { account: "1", from: ctx.today, to: ctx.today })).total).toBeNull();
});

it("rejects unknown fields, missing identifiers and impossible dates", async () => {
  expect((await call("today", { id: 1 })).error).toBeTruthy();
  expect((await call("search_tasks", { from: "2026-02-30" })).error).toBeTruthy();
  expect((await call("ad_spend", { from: ctx.today, to: ctx.today })).error).toBeTruthy();
});

it("hides tasks and accounts of archived clients", async () => {
  const { db } = getDb();
  const [archived] = await db.insert(clients).values({ name: "Beta Arquivado", slug: "beta-arquivado", archivedAt: new Date() }).returning();
  const [hidden] = await db.insert(tasks).values({ clientId: archived.id, title: "Tarefa oculta" }).returning();
  await db.insert(adAccounts).values({ clientId: archived.id, platform: "meta", externalAccountId: "99", name: "Conta oculta" });
  expect(await call("task_detail", { id: hidden.id })).toEqual({ error: "Tarefa não encontrada" });
  expect(await call("search_tasks", { client: "beta-arquivado" })).toMatchObject({ error: "Cliente não encontrado" });
  expect(await call("client_summary", { client: "beta-arquivado" })).toMatchObject({ error: "Cliente não encontrado" });
  expect(await call("ad_spend", { account: "99", from: "2026-06-01", to: "2026-06-07" })).toMatchObject({ error: "Conta não encontrada" });
});

it("matches every literal title fragment in any order, ignoring case and accents", async () => {
  const search = (title: string) => call("search_tasks", { title });
  const { db } = getDb();
  const [client] = await db.insert(clients).values({ name: "Teste", slug: "teste" }).returning();
  const [task] = await db.insert(tasks).values({
    clientId: client.id, title: "Revisão da campanha de verão 50%_A",
  }).returning();
  try {
    for (const title of ["VERAO  revis", "revisão campanha", "50%", "_A", task.code.toLowerCase()]) {
      expect.soft(await search(title), title).toMatchObject({ total: 1, items: [{ id: task.id }] });
    }
    for (const title of ["verão inverno", "teste verão", "50_", "%A"]) {
      expect(await search(title)).toMatchObject({ total: 0 });
    }
    const withoutTitle = await call("search_tasks", { client: "teste" });
    expect(withoutTitle).toMatchObject({ total: 1, items: [{ id: task.id }] });
    for (const title of ["", "   ", "\u0301"]) {
      expect(await call("search_tasks", { client: "teste", title })).toEqual(withoutTitle);
    }
  } finally {
    await db.delete(tasks).where(eq(tasks.id, task.id));
    await db.delete(clients).where(eq(clients.id, client.id));
  }
});

it("keeps other people's active work visible to members and admins, excluding archived clients", async () => {
  const { db } = getDb();
  const [admin] = await db.insert(users).values({ email: "admin@example.test", role: "admin" }).returning();
  const [active, archived] = await db.insert(clients).values([
    { name: "Ativo", slug: "ativo" }, { name: "Arquivo", slug: "arquivo", archivedAt: new Date() },
  ]).returning();
  const title = "Campanha especial";
  const visible = await db.insert(tasks).values([ctx.userId, admin.id].map(assigneeId =>
    ({ clientId: active.id, title, assigneeId }))).returning();
  await db.insert(tasks).values({ clientId: archived.id, title, assigneeId: ctx.userId });
  for (const userId of [ctx.userId, admin.id]) {
    const search = async (filters: object) =>
      JSON.parse(await toolOutput("search_tasks", JSON.stringify({ title, ...filters }), { ...ctx, userId }));
    expect((await search({})).items.map((t: { id: string }) => t.id).sort()).toEqual(visible.map(t => t.id).sort());
    for (const filters of [{}, { client: "ativo" }, { title: "especial CAMP" }]) {
      expect.soft(await search(filters)).toMatchObject({
        total: 2, items: visible.map(({ code, title }) => ({ code, title })),
      });
    }
    expect.soft(await search({ assignee: "eu" })).toMatchObject({
      total: 1, items: [{ id: visible.find(t => t.assigneeId === userId)!.id }],
    });
    expect(await search({ client: "arquivo" })).toEqual({ error: "Cliente não encontrado", slugs: [] });
  }
});
