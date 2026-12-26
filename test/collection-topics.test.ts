import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { getDb } from "@/db/client";
import { clients, tasks } from "@/db/schema";
import {
  createActivityType,
  createClient,
  getClientOverdueSplit,
  getTaskGroupCounts,
  listCollectionTopics,
  updateClient,
} from "@/data";
import type { CollectionTopic, PriorityViewer, TopicOrder } from "@/data";
import { setupAgentTestDb, teardownAgentTestDb } from "./agent-test-db";
import { createFixtures, insertTaskRow } from "./fixtures";

// The admin numbers are global, so this file runs on a database of its own.
const fx = createFixtures();
beforeAll(() => setupAgentTestDb("topics"), 60_000);
afterAll(() => teardownAgentTestDb());
afterEach(async () => {
  const { db } = getDb();
  await db.delete(tasks);
  await db.delete(clients);
});

// A fixed Friday morning in São Paulo (UTC-3): today is 2026-12-18.
const NOW = new Date("2026-12-18T13:00:00Z");
const noon = (day: string) => `${day}T15:00:00Z`;
const YESTERDAY = noon("2026-12-17");
const LAST_WEEK = noon("2026-12-10");
const LONG_AGO = noon("2026-10-05");
const TODAY = noon("2026-12-18");
const NEXT_MONTH = noon("2027-01-20");

async function viewer(isAdmin: boolean): Promise<PriorityViewer> {
  const user = await fx.createUser();
  return { userId: user.id, isAdmin };
}

async function newClient(name = "Cliente Exemplo") {
  return createClient({ name, slug: fx.slug() });
}

async function umbrellaType() {
  return createActivityType({ name: fx.name("Campanha"), area: "management", isUmbrella: true });
}

/** A task that waits on the client unless `extra` says otherwise. */
async function task(
  clientId: string,
  title: string,
  dueAt: string | null,
  extra: Partial<Parameters<typeof insertTaskRow>[0]> & { assigneeId?: string } = {},
) {
  const { assigneeId, ...values } = extra;
  const row = await insertTaskRow({ clientId, title, dueAt, status: "awaiting_client", ...values });
  if (assigneeId) await getDb().db.update(tasks).set({ assigneeId }).where(eq(tasks.id, row.id));
  return row;
}

/**
 * The topics, after checking what must hold for any data: no top-level task appears twice, both orders hold
 * the same topics, and their tasks add up to the overdue "with the client" of the count base, per client too.
 */
async function checkedTopics(who: PriorityViewer, order: TopicOrder = "most_tasks", now = NOW) {
  const topics = await listCollectionTopics(who, order, now);
  expect(new Set(topics.map((topic) => topic.id)).size).toBe(topics.length);
  const byId = (rows: CollectionTopic[]) => [...rows].sort((a, b) => a.id.localeCompare(b.id));
  const other = await listCollectionTopics(who, order === "oldest" ? "most_tasks" : "oldest", now);
  expect(byId(other)).toEqual(byId(topics));

  const sum = (rows: CollectionTopic[]) => rows.reduce((total, topic) => total + topic.taskCount, 0);
  expect(sum(topics)).toBe((await getTaskGroupCounts(who, now)).overdue.withClient);
  const split = (await getClientOverdueSplit(who, now)).filter((row) => row.withClient > 0);
  expect(new Set(topics.map((topic) => topic.clientId))).toEqual(new Set(split.map((row) => row.clientId)));
  for (const row of split) {
    const own = topics.filter((topic) => topic.clientId === row.clientId);
    expect(sum(own)).toBe(row.withClient);
    expect(Math.min(...own.map((topic) => topic.oldestDue.getTime()))).toBe(row.oldestDueWithClient!.getTime());
  }
  return topics;
}

const summary = (topics: CollectionTopic[]) => topics.map((topic) => [topic.title, topic.taskCount]);

describe("listCollectionTopics", () => {
  it("limits message items to three distinct labels from the same counted tasks", async () => {
    const { id: clientId } = await newClient();
    const who = await viewer(false);
    const root = await task(clientId, "Campanha", null);
    const own = { parentId: root.id, assigneeId: who.userId };
    const type = await createActivityType({ name: "Arte", area: "management" });
    for (const title of ["Peça um", "Peça dois"]) {
      await task(clientId, title, LAST_WEEK, { ...own, activityTypeId: type.id });
    }
    for (const title of ["Foto", "Mapa", "Vídeo"]) await task(clientId, title, YESTERDAY, own);
    await task(clientId, "Alheia", LONG_AGO, { parentId: root.id });
    await task(clientId, "Ainda em dia", TODAY, own);
    const [topic] = await listCollectionTopics(who, "most_tasks", NOW, { clientId, withItems: true });
    expect(topic.items).toEqual(["arte", "Foto", "Mapa"]);
    expect(topic.taskCount).toBe(5);
    expect(topic.oldestDue).toEqual(new Date(LAST_WEEK));
  });

  it("counts duplicate labels only once before taking three items", async () => {
    const { id: clientId } = await newClient();
    const who = await viewer(false);
    const root = await task(clientId, "Campanha", null);
    const own = { parentId: root.id, assigneeId: who.userId };
    const type = await createActivityType({ name: "SEO", area: "management" });
    await task(clientId, "Peça", LAST_WEEK, { ...own, activityTypeId: type.id });
    for (const title of ["SEO", "Texto", "Vídeo"]) await task(clientId, title, YESTERDAY, own);
    const [topic] = await listCollectionTopics(who, "most_tasks", NOW, { clientId, withItems: true });
    expect(topic.items).toEqual(["SEO", "Texto", "Vídeo"]);
    expect(topic.taskCount).toBe(4);
  });

  it("answers an empty list when there is nothing", async () => {
    await task((await newClient()).id, "Com a agência", YESTERDAY, { status: "todo" });
    expect(await checkedTopics(await viewer(true))).toEqual([]);
  });

  it("adds up the top-level task, its children and grandchildren in one topic", async () => {
    const client = await newClient();
    const root = await task(client.id, "Principal", YESTERDAY, { status: "client_review" });
    const child = await task(client.id, "Filha", LAST_WEEK, { parentId: root.id });
    await task(client.id, "Outra filha", TODAY, { parentId: root.id });
    await task(client.id, "Neta", LONG_AGO, { parentId: child.id });

    expect(await checkedTopics(await viewer(true))).toEqual([
      {
        id: root.id,
        code: root.code,
        title: "Principal",
        clientId: client.id,
        clientName: "Cliente Exemplo",
        clientSlug: client.slug,
        taskCount: 3,
        oldestDue: new Date(LONG_AGO),
      },
    ]);
  });

  it("finds the topic by what is below it, whatever the state of the top-level task", async () => {
    const client = await newClient();
    const umbrella = await task(client.id, "Guarda-chuva", LONG_AGO, { activityTypeId: (await umbrellaType()).id });
    const middle = await task(client.id, "Filha com a agência", LONG_AGO, { parentId: umbrella.id, status: "todo" });
    await task(client.id, "Neta", YESTERDAY, { parentId: middle.id });
    const done = await task(client.id, "Principal concluída", LONG_AGO, { status: "done" });
    await task(client.id, "Filha", LAST_WEEK, { parentId: done.id });

    const topics = await checkedTopics(await viewer(true));
    expect(summary(topics)).toEqual([
      ["Principal concluída", 1],
      ["Guarda-chuva", 1],
    ]);
    // The deadline comes from the counted tasks only, not from the late ones around them.
    expect(topics.map((topic) => topic.oldestDue)).toEqual([new Date(LAST_WEEK), new Date(YESTERDAY)]);
  });

  it("needs one task that is both overdue and with the client", async () => {
    const client = await newClient();
    await task(client.id, "Com o cliente, vence hoje", TODAY);
    await task(client.id, "Com o cliente, no prazo", NEXT_MONTH, { status: "client_review" });
    await task(client.id, "Com o cliente, sem prazo", null);
    await task(client.id, "Atrasada com a agência", LONG_AGO, { status: "internal_review" });
    await task(client.id, "Concluída", LONG_AGO, { status: "done" });
    // The two halves in different tasks of the same tree are still not a topic.
    const late = await task(client.id, "Atrasada", LONG_AGO, { status: "todo" });
    await task(client.id, "Filha com o cliente", NEXT_MONTH, { parentId: late.id });
    await task(client.id, "Filha concluída", LONG_AGO, { parentId: late.id, status: "done" });

    expect(await checkedTopics(await viewer(true))).toEqual([]);
  });

  it("leaves out a childless umbrella: it is with the agency whatever is stored", async () => {
    const client = await newClient();
    const activityTypeId = (await umbrellaType()).id;
    await task(client.id, "Guarda-chuva sem filhas", LONG_AGO, { activityTypeId });
    const root = await task(client.id, "Principal", null, { status: "todo" });
    await task(client.id, "Guarda-chuva filha, sem filhas", LONG_AGO, { activityTypeId, parentId: root.id });

    const me = await viewer(true);
    expect(await checkedTopics(me)).toEqual([]);
    expect((await getTaskGroupCounts(me, NOW)).overdue).toEqual({ withAgency: 2, withClient: 0 });
  });

  it("leaves out archived clients", async () => {
    const archived = await newClient("Cliente Arquivado");
    const root = await task(archived.id, "Fora", LONG_AGO);
    await task(archived.id, "Filha fora", LONG_AGO, { parentId: root.id });
    await task((await newClient()).id, "Dentro", YESTERDAY);
    await updateClient(archived.id, { archived: true });

    expect(summary(await checkedTopics(await viewer(true)))).toEqual([["Dentro", 1]]);
  });

  it("counts for a member only their own tasks, even under someone else's, and for an admin all", async () => {
    const client = await newClient();
    const [admin, member, other] = [await viewer(true), await viewer(false), await viewer(false)];
    const shared = await task(client.id, "Dividida", LONG_AGO, { assigneeId: other.userId });
    await task(client.id, "Filha do membro", YESTERDAY, { parentId: shared.id, assigneeId: member.userId });
    await task(client.id, "Filha sem responsável", LAST_WEEK, { parentId: shared.id });
    await task(client.id, "Só de outra pessoa", YESTERDAY, { assigneeId: other.userId });

    const mine = await checkedTopics(member);
    expect(summary(mine)).toEqual([["Dividida", 1]]);
    expect(mine[0].oldestDue).toEqual(new Date(YESTERDAY));
    expect(summary(await checkedTopics(other))).toEqual([
      ["Dividida", 1],
      ["Só de outra pessoa", 1],
    ]);
    expect(summary(await checkedTopics(admin))).toEqual([
      ["Dividida", 3],
      ["Só de outra pessoa", 1],
    ]);
    expect(await checkedTopics(await viewer(false))).toEqual([]);
  });

  it("sorts by more tasks or by oldest, each breaking ties by the other and then by task number", async () => {
    const [a, b] = [await newClient("Cliente A"), await newClient("Cliente B")];
    const topic = async (clientId: string, title: string, ...dueDates: string[]) => {
      const root = await task(clientId, title, null, { status: "todo" });
      for (const dueAt of dueDates) await task(clientId, `Filha de ${title}`, dueAt, { parentId: root.id });
    };
    await topic(b.id, "Uma, ontem (1)", YESTERDAY);
    await topic(a.id, "Uma, ontem (2)", YESTERDAY);
    await topic(a.id, "Duas, semana passada", YESTERDAY, LAST_WEEK);
    await topic(b.id, "Duas, outubro", LONG_AGO, YESTERDAY);
    // Same day as "Duas, outubro" at an earlier hour: a deadline is a day, so the hour does not decide.
    await topic(a.id, "Uma, outubro", "2026-10-05T10:00:00Z");
    await topic(a.id, "Três, ontem", YESTERDAY, YESTERDAY, YESTERDAY);

    const me = await viewer(true);
    const titles = async (order?: TopicOrder) => (await checkedTopics(me, order)).map((row) => row.title);
    expect(await titles("most_tasks")).toEqual([
      "Três, ontem",
      "Duas, outubro",
      "Duas, semana passada",
      "Uma, outubro",
      "Uma, ontem (1)",
      "Uma, ontem (2)",
    ]);
    expect(await titles("oldest")).toEqual([
      "Duas, outubro",
      "Uma, outubro",
      "Duas, semana passada",
      "Três, ontem",
      "Uma, ontem (1)",
      "Uma, ontem (2)",
    ]);
    // More tasks first is the default: its first three are the initial suggestion.
    expect(await listCollectionTopics(me, undefined, NOW)).toEqual(await listCollectionTopics(me, "most_tasks", NOW));
  });

  it("turns the day at midnight in São Paulo, not in UTC", async () => {
    // 23:00 of the 18th in São Paulo, already the 19th in UTC.
    await task((await newClient()).id, "Dia 18 à noite", "2026-12-19T02:00:00Z");
    const me = await viewer(true);
    expect(await checkedTopics(me, "most_tasks", new Date("2026-12-19T02:30:00Z"))).toEqual([]); // 23:30 of the 18th
    const afterMidnight = await checkedTopics(me, "most_tasks", new Date("2026-12-19T03:00:00Z")); // 00:00 of the 19th
    expect(summary(afterMidnight)).toEqual([["Dia 18 à noite", 1]]);
  });

  it("rejects an order that does not exist and an invalid viewer", async () => {
    const me = await viewer(true);
    await expect(listCollectionTopics(me, "todas" as TopicOrder, NOW)).rejects.toMatchObject({ code: "invalid_input" });
    await expect(listCollectionTopics({ userId: "x", isAdmin: true }, "oldest", NOW)).rejects.toMatchObject({
      code: "invalid_input",
    });
  });

  it("runs once, in a read-only repeatable read transaction", async () => {
    const me = await viewer(true);
    const spy = vi.spyOn(getDb().db, "transaction");
    try {
      await listCollectionTopics(me, "most_tasks", NOW);
      expect(spy.mock.calls.map(([, config]) => config)).toEqual([
        { isolationLevel: "repeatable read", accessMode: "read only" },
      ]);
    } finally {
      spy.mockRestore();
    }
  });
});
