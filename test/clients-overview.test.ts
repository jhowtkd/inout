// The rules of the "Clientes" screen (#177), with the database: who comes first and why, who waits on an answer, and
// that every number is the length of the list it opens.
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import {
  createActivityType,
  createClient,
  getClientsOverview,
  getTaskGroupCounts,
  listOverdueTasks,
  updateClient,
  type ClientsOverview,
  type PriorityViewer,
} from "@/data";
import { getDb } from "@/db/client";
import { adAccounts, agentAlerts, clients, tasks } from "@/db/schema";
import { setupAgentTestDb, teardownAgentTestDb } from "./agent-test-db";
import { createFixtures, insertTaskRow } from "./fixtures";

// The admin numbers are global, so this file runs on a database of its own.
const fx = createFixtures();
beforeAll(() => setupAgentTestDb("clients_overview"), 60_000);
afterAll(() => teardownAgentTestDb());
afterEach(async () => {
  const { db } = getDb();
  await db.delete(agentAlerts);
  await db.delete(tasks);
  await db.delete(adAccounts);
  await db.delete(clients);
});

// A fixed Friday morning in São Paulo (UTC-3): today is 2026-12-18.
const NOW = new Date("2026-12-18T13:00:00Z");
const noon = (day: string) => `${day}T15:00:00Z`;
const YESTERDAY = noon("2026-12-17");
const LONG_AGO = noon("2026-10-05");

async function viewer(isAdmin: boolean): Promise<PriorityViewer> {
  return { userId: (await fx.createUser()).id, isAdmin };
}
const newClient = (name: string) => createClient({ name, slug: fx.slug() });

async function task(
  clientId: string,
  title: string,
  dueAt: string | null,
  { assigneeId, ...values }: Partial<Parameters<typeof insertTaskRow>[0]> & { assigneeId?: string } = {},
) {
  const row = await insertTaskRow({ clientId, title, dueAt, status: "todo", ...values });
  if (assigneeId) await getDb().db.update(tasks).set({ assigneeId }).where(eq(tasks.id, row.id));
  return row;
}
async function waitingTasks(clientId: string, dueDays: string[], assigneeId?: string) {
  for (const day of dueDays) await task(clientId, "À espera", noon(day), { status: "awaiting_client", assigneeId });
}

let sequence = 0;
async function alert(clientId: string | null, values: Partial<typeof agentAlerts.$inferInsert> = {}) {
  sequence += 1;
  await getDb().db.insert(agentAlerts).values({
    agent: "meta_ads",
    kind: "no_spend_active",
    severity: "warning",
    title: `Aviso ${sequence}`,
    detail: "Detalhe.",
    metrics: {},
    dedupeKey: `chave-${sequence}`,
    clientId,
    ...values,
  });
}

const startOf = ({ start }: ClientsOverview) => start.map(({ clientName, reason }) => [clientName, reason.kind]);
const waitingOf = ({ waiting }: ClientsOverview) => waiting.map(({ clientName, taskCount }) => [clientName, taskCount]);

/** The overview, after checking what must hold for any data: each number is the length of the list it opens. */
async function overview(who: PriorityViewer, now = NOW): Promise<ClientsOverview> {
  const result = await getClientsOverview(who, now);
  const lateWithClient = (clientId?: string) =>
    listOverdueTasks(who, { slice: "todas", holder: "client", ...(clientId ? { clientId } : {}) }, now).then((page) => page.lines);
  expect(result.waitingTasks).toBe((await lateWithClient()).length);
  for (const row of [...result.waiting, ...result.mostWaiting]) {
    const listed = await lateWithClient(row.clientId);
    expect(row.taskCount, row.clientName).toBe(listed.length);
    expect(row.oldestDue).toEqual(listed.at(-1)!.dueAt);
  }
  const open = result.clients.reduce((sum, row) => sum + (row.openTasks ?? 0), 0);
  expect(open).toBe((await getTaskGroupCounts(who, now)).total);
  const shown = [...result.start, ...result.waiting].map(({ clientId }) => clientId);
  expect(new Set(shown).size).toBe(shown.length);
  return result;
}

describe("getClientsOverview: por onde começar", () => {
  it("goes by alert, then deadline of the next days, then urgent late work, and names each client once", async () => {
    const [urgent, soon, alerted, calm] = await Promise.all(
      ["Academia", "Bistrô", "Clínica", "Doceria"].map(newClient),
    );
    await task(urgent.id, "Urgente", YESTERDAY, { priority: "urgent" });
    await task(soon.id, "Vitrine", noon("2026-12-22"));
    // Every reason applies to this one: only the first is given.
    await alert(alerted.id);
    await task(alerted.id, "Também vence", noon("2026-12-19"));
    await task(alerted.id, "Também é urgente", YESTERDAY, { priority: "urgent" });
    await task(calm.id, "Atrasada comum", YESTERDAY);

    const { start } = await overview(await viewer(true));
    expect(start).toMatchObject([
      { clientName: "Clínica", clientSlug: alerted.slug, reason: { kind: "alert", alerts: [{ kind: "no_spend_active" }] } },
      { clientName: "Bistrô", reason: { kind: "due_soon", title: "Vitrine", dueAt: new Date(noon("2026-12-22")) } },
      { clientName: "Academia", reason: { kind: "urgent_late", title: "Urgente", dueAt: new Date(YESTERDAY) } },
    ]);
  });

  it("stops at three, and what is left out may still wait on an answer", async () => {
    const rows = await Promise.all(["A", "B", "C", "D"].map(newClient));
    for (const [index, { id }] of rows.entries()) await task(id, "Vence", noon(`2026-12-${19 + index}`));
    await waitingTasks(rows[3]!.id, ["2026-12-01"]);
    const result = await overview(await viewer(true));
    expect(startOf(result)).toEqual([["A", "due_soon"], ["B", "due_soon"], ["C", "due_soon"]]);
    expect(waitingOf(result)).toEqual([["D", 1]]);
  });

  it("puts the worst alert first and then the oldest, whatever the name", async () => {
    const [a, b, c] = await Promise.all(["A", "B", "C"].map(newClient));
    await alert(a.id, { severity: "warning", createdAt: new Date("2026-12-10T12:00:00Z") });
    await alert(b.id, { severity: "warning", createdAt: new Date("2026-12-01T12:00:00Z") });
    await alert(c.id, { severity: "info", createdAt: new Date("2026-11-01T12:00:00Z") });
    await alert(c.id, { severity: "critical", createdAt: new Date("2026-12-17T12:00:00Z") });
    const { start } = await overview(await viewer(true));
    expect(start.map(({ clientName }) => clientName)).toEqual(["C", "B", "A"]);
    expect(start[0]!.reason).toMatchObject({ kind: "alert", alerts: [{ severity: "critical" }, { severity: "info" }] });
  });

  it("counts only alerts still open and of a client", async () => {
    const [seen, resolved] = await Promise.all(["Visto", "Resolvido"].map(newClient));
    await alert(seen.id, { state: "acknowledged" });
    await alert(resolved.id, { state: "resolved" });
    await alert(null, { kind: "run_missed", severity: "critical" });
    expect((await overview(await viewer(true))).start).toEqual([]);
  });

  it("takes the deadlines from today to seven days ahead, with the agency", async () => {
    const [late, today, last, beyond, waiting] = await Promise.all(
      ["Ontem", "Hoje", "Sete dias", "Oito dias", "Com o cliente"].map(newClient),
    );
    await task(late.id, "Tarefa", YESTERDAY);
    await task(last.id, "Tarefa", noon("2026-12-25"));
    await task(today.id, "Tarefa", noon("2026-12-18"));
    await task(beyond.id, "Tarefa", noon("2026-12-26"));
    await task(waiting.id, "Tarefa", noon("2026-12-19"), { status: "client_review" });
    expect(startOf(await overview(await viewer(true)))).toEqual([["Hoje", "due_soon"], ["Sete dias", "due_soon"]]);
  });

  it("leaves out urgent work that is not late, or that waits on the client", async () => {
    const [undated, far, waiting, done] = await Promise.all(["Sem prazo", "Longe", "Cliente", "Concluída"].map(newClient));
    await task(undated.id, "Tarefa", null, { priority: "urgent" });
    await task(far.id, "Tarefa", noon("2027-02-01"), { priority: "urgent" });
    await task(waiting.id, "Tarefa", YESTERDAY, { priority: "urgent", status: "awaiting_client" });
    await task(done.id, "Tarefa", YESTERDAY, { priority: "urgent", status: "done" });
    expect((await overview(await viewer(true))).start).toEqual([]);
  });

  it("names the nearest deadline and the oldest urgent, and breaks a tie by the task number and the client name", async () => {
    const [zebra, abelha, urgent] = await Promise.all(["Zebra", "Abelha", "Urso"].map(newClient));
    await task(zebra.id, "Depois", noon("2026-12-23"));
    // The same day at another hour is still the same day.
    await task(zebra.id, "Primeira do dia", "2026-12-21T20:00:00Z");
    await task(zebra.id, "Segunda do dia", "2026-12-21T12:00:00Z");
    await task(abelha.id, "Mesmo dia", "2026-12-21T22:00:00Z");
    await task(urgent.id, "Recente", YESTERDAY, { priority: "urgent" });
    await task(urgent.id, "Antiga", LONG_AGO, { priority: "urgent" });
    const { start } = await overview(await viewer(true));
    expect(start.map(({ clientName, reason }) => [clientName, "title" in reason && reason.title])).toEqual([
      ["Abelha", "Mesmo dia"],
      ["Zebra", "Primeira do dia"],
      ["Urso", "Antiga"],
    ]);
  });

  it("counts a subtask, and leaves out the umbrella that has it", async () => {
    const client = await newClient("Cliente");
    const umbrella = await createActivityType({ name: fx.name("Campanha"), area: "management", isUmbrella: true });
    const mother = await task(client.id, "Guarda-chuva", noon("2026-12-19"), { activityTypeId: umbrella.id });
    const child = await task(client.id, "Filha", null, { parentId: mother.id });
    await task(client.id, "Neta", noon("2026-12-22"), { parentId: child.id });
    const { start, clients: rows } = await overview(await viewer(true));
    expect(start).toMatchObject([{ reason: { kind: "due_soon", title: "Neta" } }]);
    expect(rows).toMatchObject([{ openTasks: 2 }]);
  });
});

describe("getClientsOverview: esperando resposta", () => {
  it("ranks by late tasks with the client, then by the oldest deadline, then by name, and stops at three", async () => {
    const [few, tieNew, tieOld, tieName, most] = await Promise.all(["Um", "Novo", "Velho", "Antes", "Muitas"].map(newClient));
    await waitingTasks(few.id, ["2026-01-05"]);
    await waitingTasks(tieNew.id, ["2026-12-10", "2026-12-11"]);
    await waitingTasks(tieOld.id, ["2026-11-10", "2026-12-11"]);
    await waitingTasks(tieName.id, ["2026-11-10", "2026-12-15"]);
    await waitingTasks(most.id, ["2026-12-15", "2026-12-16", "2026-12-17"]);
    // Neither is late with the client.
    await task(few.id, "No prazo", noon("2027-01-20"), { status: "client_review" });
    await task(few.id, "Com a agência", LONG_AGO);

    const result = await overview(await viewer(true));
    expect(waitingOf(result)).toEqual([["Muitas", 3], ["Antes", 2], ["Velho", 2]]);
    expect(result.waiting[1]!.oldestDue).toEqual(new Date(noon("2026-11-10")));
    expect(result.waitingTasks).toBe(10);
  });

  it("does not repeat a client of the first block, which the agent still counts", async () => {
    const [top, second, third, fourth] = await Promise.all(["Topo", "Segundo", "Terceiro", "Quarto"].map(newClient));
    await alert(top.id);
    await waitingTasks(top.id, ["2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04"]);
    await waitingTasks(second.id, ["2026-12-01", "2026-12-02", "2026-12-03"]);
    await waitingTasks(third.id, ["2026-12-01", "2026-12-02"]);
    await waitingTasks(fourth.id, ["2026-12-01"]);
    const result = await overview(await viewer(true));
    expect(startOf(result)).toEqual([["Topo", "alert"]]);
    expect(waitingOf(result)).toEqual([["Segundo", 3], ["Terceiro", 2], ["Quarto", 1]]);
    expect(result.mostWaiting.map(({ clientName }) => clientName)).toEqual(["Topo", "Segundo", "Terceiro"]);
  });
});

describe("getClientsOverview: the day, the people and the clients", () => {
  it("turns the day at midnight in São Paulo, not in UTC", async () => {
    const [soon, waiting] = await Promise.all(["Vence dia 18", "Espera"].map(newClient));
    await task(soon.id, "Prazo", noon("2026-12-18"), { priority: "urgent" });
    await waitingTasks(waiting.id, ["2026-12-18"]);
    const me = await viewer(true);

    const lateEvening = await overview(me, new Date("2026-12-19T02:30:00Z")); // 23:30 of the 18th
    expect(lateEvening.today).toBe("2026-12-18");
    expect(startOf(lateEvening)).toEqual([["Vence dia 18", "due_soon"]]);
    expect(lateEvening.waiting).toEqual([]);

    const afterMidnight = await overview(me, new Date("2026-12-19T03:00:00Z")); // 00:00 of the 19th
    expect(afterMidnight.today).toBe("2026-12-19");
    expect(startOf(afterMidnight)).toEqual([["Vence dia 18", "urgent_late"]]);
    expect(waitingOf(afterMidnight)).toEqual([["Espera", 1]]);
  });

  it("shows a member their own work and the alerts of their clients, and still lists every client", async () => {
    const [mine, theirs] = await Promise.all(["Meu", "De outra pessoa"].map(newClient));
    const [member, other] = [await viewer(false), await viewer(false)];
    await task(mine.id, "Minha", YESTERDAY, { assigneeId: member.userId, priority: "urgent" });
    await waitingTasks(mine.id, ["2026-12-01"], other.userId);
    await waitingTasks(theirs.id, ["2026-12-01"], other.userId);
    await task(theirs.id, "Vence", noon("2026-12-19"), { assigneeId: other.userId });
    await alert(theirs.id);

    const own = await overview(member);
    expect(own.isAgencyWide).toBe(false);
    expect(startOf(own)).toEqual([["Meu", "urgent_late"]]);
    expect(own.waiting).toEqual([]);
    expect(own.clients).toMatchObject([
      { name: "De outra pessoa", openTasks: 0 },
      { name: "Meu", openTasks: 1 },
    ]);
    expect(startOf(await overview(other))).toEqual([["De outra pessoa", "alert"]]);

    const all = await overview(await viewer(true));
    expect(all.isAgencyWide).toBe(true);
    expect(startOf(all)).toEqual([["De outra pessoa", "alert"], ["Meu", "urgent_late"]]);
    expect(all.waitingTasks).toBe(2);
  });

  it("keeps archived clients out of the blocks and the counts, at the end of the list", async () => {
    const [gone, active] = await Promise.all(["Arquivado", "Zelo"].map(newClient));
    await task(gone.id, "Vence", noon("2026-12-19"));
    await waitingTasks(gone.id, ["2026-12-01"]);
    await updateClient(gone.id, { archived: true });
    const result = await overview(await viewer(true));
    expect([result.start, result.waiting, result.waitingTasks]).toEqual([[], [], 0]);
    expect(result.clients).toEqual([
      { id: active.id, name: "Zelo", slug: active.slug, openTasks: 0, archivedAt: null },
      { id: gone.id, name: "Arquivado", slug: gone.slug, openTasks: null, archivedAt: expect.any(Date) },
    ]);
  });

  it("lists the names in the Portuguese order, accents included, whatever the collation of the database", async () => {
    for (const name of ["Sorveteria", "Ótica", "abacate", "Padaria"]) await newClient(name);
    const old = await newClient("Ábaco");
    await updateClient(old.id, { archived: true });
    expect((await getClientsOverview(await viewer(true), NOW)).clients.map(({ name }) => name)).toEqual([
      "abacate",
      "Ótica",
      "Padaria",
      "Sorveteria",
      "Ábaco",
    ]);
  });

  it("answers empty without any client", async () => {
    expect(await overview(await viewer(true))).toEqual({
      today: "2026-12-18",
      isAgencyWide: true,
      start: [],
      waiting: [],
      mostWaiting: [],
      waitingTasks: 0,
      clients: [],
    });
  });

  it("reads one snapshot, with as many queries for ten clients as for one", async () => {
    const me = await viewer(true);
    const { db, pool } = getDb();
    const queriesOf = async () => {
      const client = await pool.connect();
      const spy = vi.spyOn(Object.getPrototypeOf(client) as typeof client, "query");
      client.release();
      try {
        await getClientsOverview(me, NOW);
        return spy.mock.calls.length;
      } finally {
        spy.mockRestore();
      }
    };
    const fill = async (name: string) => {
      const { id } = await newClient(name);
      await alert(id);
      await waitingTasks(id, ["2026-12-01"]);
    };
    await fill("Cliente 0");
    const one = await queriesOf();
    for (let index = 1; index < 10; index++) await fill(`Cliente ${index}`);
    expect(await queriesOf()).toBe(one);

    const spy = vi.spyOn(db, "transaction");
    try {
      await getClientsOverview(me, NOW);
      expect(spy.mock.calls.map(([, config]) => config)).toEqual([{ isolationLevel: "repeatable read", accessMode: "read only" }]);
    } finally {
      spy.mockRestore();
    }
  });

  it("rejects an invalid viewer", async () => {
    await expect(getClientsOverview({ userId: "x", isAdmin: true }, NOW)).rejects.toMatchObject({ code: "invalid_input" });
  });
});
