import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { asc, eq, inArray, sql } from "drizzle-orm";
import { getDb } from "@/db/client";
import { clients, taskEvents, tasks, users } from "@/db/schema";
import {
  CHASE_UNDO_WINDOW_MS,
  createClient,
  getTaskChases,
  getTopicChases,
  listCollectionTopics,
  registerClientChase,
  undoClientChase,
} from "@/data";
import type { PriorityViewer } from "@/data";
import { setupAgentTestDb, teardownAgentTestDb } from "./agent-test-db";
import { createFixtures, insertTaskRow } from "./fixtures";

// A database of its own: one test installs a trigger to break a write halfway.
const fx = createFixtures();
beforeAll(() => setupAgentTestDb("collection"), 60_000);
afterAll(() => teardownAgentTestDb());
afterEach(async () => {
  const { db } = getDb();
  await db.delete(tasks);
  await db.delete(clients);
});

const LATE = "2020-01-10T15:00:00Z";
const FUTURE = "2999-01-10T15:00:00Z";
const CONFLICT = { name: "DataError", code: "conflict" };

async function viewer(isAdmin = true): Promise<PriorityViewer> {
  return { userId: (await fx.createUser()).id, isAdmin };
}

const newClient = () => createClient({ name: "Cliente Exemplo", slug: fx.slug() });

/** A late task that waits on the client unless `extra` says otherwise. */
async function task(
  clientId: string,
  extra: Partial<Parameters<typeof insertTaskRow>[0]> & { assigneeId?: string } = {},
) {
  const { assigneeId, ...values } = extra;
  const row = await insertTaskRow({ clientId, title: "Tarefa", dueAt: LATE, status: "awaiting_client", ...values });
  if (assigneeId) await getDb().db.update(tasks).set({ assigneeId }).where(eq(tasks.id, row.id));
  return row;
}

/** The chase events of the tasks, oldest first. */
async function chaseEvents(...taskIds: string[]) {
  return getDb()
    .db.select()
    .from(taskEvents)
    .where(
      sql`${inArray(taskEvents.taskId, taskIds)} and ${taskEvents.kind}::text in ('client_chased', 'client_chase_reverted')`,
    )
    .orderBy(asc(taskEvents.createdAt), asc(taskEvents.id));
}

const kinds = async (...taskIds: string[]) => (await chaseEvents(...taskIds)).map((event) => event.kind);

async function dateEvents(eventIds: string[], at: string) {
  await getDb().db.update(taskEvents).set({ createdAt: new Date(at) }).where(inArray(taskEvents.id, eventIds));
}

const createdAt = async (eventId: string) =>
  (await getDb().db.select().from(taskEvents).where(eq(taskEvents.id, eventId)))[0].createdAt;

const after = async (eventId: string, ms: number) => new Date((await createdAt(eventId)).getTime() + ms);

/** Every insert of an event for this task fails until the returned function runs. */
async function breakEventsOf(taskId: string) {
  const { db } = getDb();
  await db.execute(sql.raw(`create function break_event() returns trigger language plpgsql as $$
    begin if new.task_id = '${taskId}' then raise exception 'falha simulada'; end if; return new; end $$`));
  await db.execute(sql.raw("create trigger break_event before insert on task_events for each row execute function break_event()"));
  return async () => {
    await db.execute(sql.raw("drop trigger break_event on task_events"));
    await db.execute(sql.raw("drop function break_event()"));
  };
}

describe("registerClientChase", () => {
  it("records one event per late task with the client of one topic, and answers it as chased today", async () => {
    const who = await viewer();
    const client = await newClient();
    const root = await task(client.id, { title: "Principal", status: "client_review" });
    const child = await task(client.id, { parentId: root.id });
    const grandchild = await task(client.id, { parentId: child.id });
    const withAgency = await task(client.id, { parentId: root.id, status: "todo" });
    const notLate = await task(client.id, { parentId: root.id, dueAt: FUTURE });
    const [before] = await getDb().db.select().from(tasks).where(eq(tasks.id, root.id));

    const result = await registerClientChase(who, [root.id], "whatsapp");

    const events = await chaseEvents(root.id, child.id, grandchild.id);
    expect(events.map((event) => event.taskId).sort()).toEqual([root.id, child.id, grandchild.id].sort());
    expect(events.map((event) => event.id).sort()).toEqual([...result.eventIds].sort());
    expect(await kinds(withAgency.id, notLate.id)).toEqual([]);
    // One instant for the whole record, and nothing in it but the channel: no message, no client data.
    expect(new Set(events.map((event) => event.createdAt.getTime())).size).toBe(1);
    for (const event of events) {
      expect(event).toMatchObject({
        kind: "client_chased",
        actorType: "user",
        actorUserId: who.userId,
        actorLabel: null,
        from: null,
        to: { channel: "whatsapp" },
        fromPosition: null,
      });
      expect(Object.keys(event.to as object)).toEqual(["channel"]);
    }
    expect(result.topics).toEqual([
      {
        id: root.id,
        chasedToday: true,
        last: { at: events[0].createdAt, channel: "whatsapp", author: { name: null, email: expect.any(String) } },
      },
    ]);
    // The stage, the deadline and the version of the task stay as they were.
    expect((await getDb().db.select().from(tasks).where(eq(tasks.id, root.id)))[0]).toEqual(before);
  });

  it("records several topics, of more than one client, in one go and repeats none", async () => {
    const who = await viewer();
    const first = await task((await newClient()).id);
    const second = await task((await newClient()).id);
    const untouched = await task(second.clientId);

    const result = await registerClientChase(who, [second.id, first.id, second.id.toUpperCase()], "email");

    expect(result.eventIds).toHaveLength(2);
    expect(result.topics.map((topic) => [topic.id, topic.chasedToday])).toEqual([
      [second.id, true],
      [first.id, true],
    ]);
    expect(await kinds(first.id, second.id)).toEqual(["client_chased", "client_chased"]);
    expect(await getTopicChases([untouched.id])).toEqual([{ id: untouched.id, chasedToday: false, last: null }]);
  });

  it("covers exactly the tasks the topic counts, for an admin and for a member", async () => {
    const admin = await viewer();
    const member = await viewer(false);
    const client = await newClient();
    const root = await task(client.id, { assigneeId: admin.userId });
    const own = await task(client.id, { parentId: root.id, assigneeId: member.userId });
    const foreign = await task(client.id, { assigneeId: admin.userId });

    const [topic] = await listCollectionTopics(member);
    expect(topic).toMatchObject({ id: root.id, taskCount: 1 });
    expect((await registerClientChase(member, [root.id], "email")).eventIds).toHaveLength(1);
    expect(await kinds(own.id)).toEqual(["client_chased"]);
    expect(await kinds(root.id)).toEqual([]);

    // A topic with nothing of theirs is refused, and takes the whole record with it.
    await expect(registerClientChase(member, [root.id, foreign.id], "email")).rejects.toMatchObject(CONFLICT);
    expect(await kinds(root.id, own.id, foreign.id)).toEqual(["client_chased"]);

    expect((await registerClientChase(admin, [root.id], "email")).eventIds).toHaveLength(2);
  });

  it("refuses a topic with nothing late with the client, an archived client and a child in place of a topic", async () => {
    const who = await viewer();
    const client = await newClient();
    const good = await task(client.id);
    const child = await task(client.id, { parentId: good.id });
    const agency = await task(client.id, { status: "todo" });
    const archived = await newClient();
    const hidden = await task(archived.id);
    await getDb().db.update(clients).set({ archivedAt: new Date() }).where(eq(clients.id, archived.id));

    for (const bad of [agency.id, hidden.id, child.id, randomUUID()]) {
      await expect(registerClientChase(who, [good.id, bad], "whatsapp")).rejects.toMatchObject(CONFLICT);
    }
    expect(await kinds(good.id, child.id, agency.id, hidden.id)).toEqual([]);
  });

  it("refuses invalid input", async () => {
    const who = await viewer();
    const root = await task((await newClient()).id);
    const invalid = { name: "DataError", code: "invalid_input" };
    for (const ids of [[], "x", null, [1], ["nao-e-id"], root.id]) {
      await expect(registerClientChase(who, ids, "email")).rejects.toMatchObject(invalid);
      await expect(undoClientChase(who.userId, ids)).rejects.toMatchObject(invalid);
      await expect(getTopicChases(ids)).rejects.toMatchObject(invalid);
      await expect(getTaskChases(ids)).rejects.toMatchObject(invalid);
    }
    for (const channel of ["sms", "", null, { channel: "email" }]) {
      await expect(registerClientChase(who, [root.id], channel)).rejects.toMatchObject(invalid);
    }
    await expect(registerClientChase({ ...who, userId: "x" }, [root.id], "email")).rejects.toMatchObject(invalid);
    await expect(registerClientChase(who, [root.id], "email", new Date(NaN))).rejects.toMatchObject(invalid);
    await expect(undoClientChase("x", [randomUUID()])).rejects.toMatchObject(invalid);
    await expect(undoClientChase(who.userId, [randomUUID()], new Date(NaN))).rejects.toMatchObject(invalid);
    expect(await kinds(root.id)).toEqual([]);
  });

  it("leaves nothing behind when it fails halfway", async () => {
    const who = await viewer();
    const client = await newClient();
    const rows = [await task(client.id), await task(client.id), await task(client.id)];
    const ids = rows.map((row) => row.id);
    // Neither the first nor the last to be written, whatever the order of the ids.
    const repair = await breakEventsOf([...ids].sort()[1]);
    try {
      await expect(registerClientChase(who, ids, "email")).rejects.toThrow();
    } finally {
      await repair();
    }
    expect(await kinds(...ids)).toEqual([]);
    expect((await getTopicChases(ids)).some((topic) => topic.chasedToday)).toBe(false);
  });

  it("keeps both records when two people chase at the same time, and each undoes only their own", async () => {
    const [ana, bia] = [await viewer(), await viewer()];
    const client = await newClient();
    const ids = [(await task(client.id)).id, (await task(client.id)).id];

    const [first, second] = await Promise.all([
      registerClientChase(ana, ids, "whatsapp"),
      registerClientChase(bia, [...ids].reverse(), "email"),
    ]);
    expect(await kinds(...ids)).toEqual(Array(4).fill("client_chased"));

    await undoClientChase(ana.userId, first.eventIds);
    const [bianca] = await getDb().db.select().from(users).where(eq(users.id, bia.userId));
    for (const topic of await getTopicChases(ids)) {
      expect(topic).toMatchObject({ chasedToday: true, last: { channel: "email", author: { email: bianca.email } } });
    }
    await undoClientChase(bia.userId, second.eventIds);
    expect((await getTopicChases(ids)).map((topic) => topic.last)).toEqual([null, null]);
  });

  it("records nothing when the client is archived or the task moves on while the record waits", async () => {
    const who = await viewer();
    const { pool, db } = getDb();
    const changes: Record<string, (row: { id: string; clientId: string }) => [string, string]> = {
      archived: (row) => ["update clients set archived_at = now() where id = $1", row.clientId],
      done: (row) => ["update tasks set status = 'done' where id = $1", row.id],
    };
    for (const change of Object.values(changes)) {
      const row = await task((await newClient()).id);
      const other = await pool.connect();
      try {
        await other.query("begin");
        const [text, id] = change(row);
        await other.query(text, [id]);
        const pending = registerClientChase(who, [row.id], "email").then(
          () => null,
          (error: unknown) => error,
        );
        await expect
          .poll(async () => {
            const { rows } = await db.execute(
              sql`select 1 from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`,
            );
            return rows.length;
          }, { timeout: 5_000 })
          .toBeGreaterThan(0);
        await other.query("commit");
        expect(await pending).toMatchObject(CONFLICT);
      } finally {
        await other.query("rollback");
        other.release();
      }
      expect(await kinds(row.id)).toEqual([]);
    }
  });
});

describe("undoClientChase", () => {
  async function chased(count = 1) {
    const who = await viewer();
    const client = await newClient();
    const ids: string[] = [];
    for (let i = 0; i < count; i += 1) ids.push((await task(client.id)).id);
    const { eventIds } = await registerClientChase(who, ids, "whatsapp");
    return { who, client, ids, eventIds };
  }

  it("works up to the end of the window and writes the opposite event in each task", async () => {
    expect(CHASE_UNDO_WINDOW_MS).toBe(5 * 60 * 1000);
    const { who, ids, eventIds } = await chased(2);

    await undoClientChase(who.userId, eventIds, await after(eventIds[0], CHASE_UNDO_WINDOW_MS));

    const events = await chaseEvents(...ids);
    expect(events.map((event) => event.kind)).toEqual([
      "client_chased",
      "client_chased",
      "client_chase_reverted",
      "client_chase_reverted",
    ]);
    for (const event of events.slice(2)) {
      const original = events.find((row) => row.taskId === event.taskId)!;
      expect(event).toMatchObject({
        actorType: "user",
        actorUserId: who.userId,
        from: { eventId: original.id, channel: "whatsapp" },
        to: null,
      });
    }
    expect(await getTopicChases(ids)).toEqual(ids.map((id) => ({ id, chasedToday: false, last: null })));
    expect(await getTaskChases(ids)).toEqual(ids.map((id) => ({ id, chasedToday: false, last: null })));
  });

  it("refuses after the window, someone else (an admin too) and a second undo, changing nothing", async () => {
    const { who, ids, eventIds } = await chased(2);
    await expect(
      undoClientChase(who.userId, eventIds, await after(eventIds[0], CHASE_UNDO_WINDOW_MS + 1)),
    ).rejects.toMatchObject({
      ...CONFLICT,
      message: "Passaram mais de 5 minutos desde o registro: não é possível desfazer a cobrança.",
    });
    const other = await viewer(true);
    await expect(undoClientChase(other.userId, eventIds)).rejects.toMatchObject({
      ...CONFLICT,
      message: "Só quem registrou a cobrança pode desfazer.",
    });
    expect(await kinds(...ids)).toEqual(["client_chased", "client_chased"]);

    await undoClientChase(who.userId, [eventIds[0]]);
    // All or nothing: one event already undone refuses the other as well.
    await expect(undoClientChase(who.userId, eventIds)).rejects.toMatchObject({
      ...CONFLICT,
      message: "Esta cobrança já foi desfeita.",
    });
    expect((await kinds(...ids)).filter((kind) => kind === "client_chase_reverted")).toHaveLength(1);
  });

  it("lets only one of two simultaneous undos through", async () => {
    const { who, ids, eventIds } = await chased(3);
    const results = await Promise.allSettled([
      undoClientChase(who.userId, eventIds),
      undoClientChase(who.userId, [...eventIds].reverse()),
    ]);
    expect(results.map((result) => result.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(results.find((result) => result.status === "rejected")).toMatchObject({ reason: CONFLICT });
    expect((await kinds(...ids)).filter((kind) => kind === "client_chase_reverted")).toHaveLength(3);
  });

  it("leaves nothing behind when it fails halfway", async () => {
    const { who, ids, eventIds } = await chased(3);
    const repair = await breakEventsOf([...ids].sort()[1]);
    try {
      await expect(undoClientChase(who.userId, eventIds)).rejects.toThrow();
    } finally {
      await repair();
    }
    expect(await kinds(...ids)).toEqual(Array(3).fill("client_chased"));
    expect((await getTopicChases(ids)).every((topic) => topic.chasedToday)).toBe(true);
    await undoClientChase(who.userId, eventIds);
  });

  it("still works after the client is archived, the task moves on or one of the tasks is deleted", async () => {
    const { who, client, ids, eventIds } = await chased(2);
    const { db } = getDb();
    await db.update(clients).set({ archivedAt: new Date() }).where(eq(clients.id, client.id));
    await db.update(tasks).set({ status: "done" }).where(eq(tasks.id, ids[0]));
    await db.delete(tasks).where(eq(tasks.id, ids[1]));
    await undoClientChase(who.userId, eventIds);
    expect(await kinds(ids[0])).toEqual(["client_chased", "client_chase_reverted"]);
  });

  it("answers not found for an unknown event or one that is not a chase", async () => {
    const { who, ids, eventIds } = await chased();
    const [created] = await getDb()
      .db.select()
      .from(taskEvents)
      .where(sql`${taskEvents.taskId} = ${ids[0]} and ${taskEvents.kind} = 'created'`);
    for (const bad of [[randomUUID()], [created.id], [created.id, ...eventIds]]) {
      await expect(undoClientChase(who.userId, bad)).rejects.toMatchObject({ name: "DataError", code: "not_found" });
    }
    expect(await kinds(...ids)).toEqual(["client_chased"]);
  });

  it("shows the earlier chase again once the later one is undone", async () => {
    const { who, ids, eventIds } = await chased();
    const again = await registerClientChase(who, ids, "email");
    await undoClientChase(who.userId, again.eventIds);
    const at = await createdAt(eventIds[0]);
    expect(await getTopicChases(ids)).toMatchObject([{ chasedToday: true, last: { at, channel: "whatsapp" } }]);
  });
});

describe("chased today", () => {
  it("turns at midnight in São Paulo, keeps the last chase and does not cut the undo window", async () => {
    const who = await viewer();
    const root = await task((await newClient()).id);
    const { eventIds } = await registerClientChase(who, [root.id], "email");
    // 23:58 of 2026-12-17 in São Paulo (UTC-3), already the 18th in UTC.
    await dateEvents(eventIds, "2026-12-18T02:58:00Z");

    const sameDay = await getTopicChases([root.id], new Date("2026-12-18T02:59:59Z"));
    expect(sameDay).toMatchObject([{ chasedToday: true }]);
    const nextDay = new Date("2026-12-18T03:00:00Z");
    for (const read of [getTopicChases, getTaskChases]) {
      expect(await read([root.id], nextDay)).toMatchObject([
        { chasedToday: false, last: { at: new Date("2026-12-18T02:58:00Z"), channel: "email" } },
      ]);
    }
    await undoClientChase(who.userId, eventIds, new Date("2026-12-18T03:02:00Z"));
    expect(await getTopicChases([root.id], nextDay)).toMatchObject([{ last: null }]);
  });

  it("reads by task only its own chase and by topic any chase below it, whatever happened to the task since", async () => {
    const who = await viewer();
    const root = await task((await newClient()).id, { status: "todo" });
    const child = await task(root.clientId, { parentId: root.id, status: "todo" });
    const grandchild = await task(root.clientId, { parentId: child.id });
    await registerClientChase(who, [root.id], "whatsapp");
    await getDb().db.update(tasks).set({ status: "done" }).where(eq(tasks.id, grandchild.id));

    expect(await getTaskChases([root.id, child.id, grandchild.id])).toMatchObject([
      { id: root.id, chasedToday: false },
      { id: child.id, chasedToday: false },
      { id: grandchild.id, chasedToday: true },
    ]);
    expect(await getTopicChases([root.id])).toMatchObject([{ id: root.id, chasedToday: true }]);
  });

  it("keeps the chase without an author when the person's account is gone", async () => {
    const who = await viewer();
    const root = await task((await newClient()).id);
    await registerClientChase(who, [root.id], "whatsapp");
    await getDb().db.delete(users).where(eq(users.id, who.userId));
    expect(await getTopicChases([root.id])).toMatchObject([{ chasedToday: true, last: { author: null } }]);
  });
});
