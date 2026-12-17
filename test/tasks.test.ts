import { randomUUID } from "node:crypto";
import { eq, max, sql } from "drizzle-orm";
import type { PoolClient } from "pg";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { closeSharedDb, getDb } from "@/db/client";
import { taskEvents, tasks, users } from "@/db/schema";
import {
  createActivityType,
  createClient,
  createTask,
  createWorkstream,
  deleteTask,
  getCompanionSummary,
  getTask,
  listDeadlineWarningsPage,
  listTasks,
  pgErrorCode,
  setTaskPriority,
  setTaskStatus,
  updateClient,
  updateTask,
  type TaskStatus,
  type TaskWithDetails,
} from "@/data";
import { createFixtures, insertTaskRow } from "./fixtures";

const fx = createFixtures();

afterEach(() => fx.cleanup());
afterAll(() => closeSharedDb());

function newClient() {
  return createClient({ name: fx.name(), slug: fx.slug() });
}

function newType() {
  return createActivityType({ name: fx.name("Tipo"), area: "creative" });
}

function ids(list: TaskWithDetails[], own: { id: string }[]) {
  const wanted = own.map((task) => task.id);
  return list.filter((task) => wanted.includes(task.id)).map((task) => task.id);
}

async function maxPosition(status: TaskStatus) {
  const [row] = await getDb().db.select({ value: max(tasks.position) }).from(tasks).where(eq(tasks.status, status));
  return row.value ?? -1;
}

describe("createTask", () => {
  it("creates a task from a client and a title with the defaults and a friendly code", async () => {
    const client = await newClient();
    const task = await createTask({ clientId: client.id, title: "  Revisar orçamento da campanha  " });
    expect(task).toMatchObject({
      clientId: client.id,
      title: "Revisar orçamento da campanha",
      description: null,
      status: "not_started",
      priority: "normal",
      source: "manual",
      dueAt: null,
      assigneeId: null,
      activityTypeId: null,
      workstreamId: null,
      parentId: null,
      copyUrl: null,
      kvUrl: null,
      creativeUrl: null,
      landingPageUrl: null,
    });
    expect(task.number).toBeGreaterThanOrEqual(101);
    expect(task.code).toBe(`IN-${task.number}`);
  });

  it("places a new task at the end of its status group", async () => {
    const client = await newClient();
    // Positions only grow, so the new task lands above every position that existed before it
    const before = await maxPosition("not_started");
    const first = await createTask({ clientId: client.id, title: "Primeira" });
    const second = await createTask({ clientId: client.id, title: "Segunda" });
    expect(first.position).toBeGreaterThan(before);
    expect(second.position).toBeGreaterThan(first.position);
  });

  it("accepts every optional field", async () => {
    const client = await newClient();
    const type = await newType();
    const front = await createWorkstream({ clientId: client.id, name: "Varejo" });
    const task = await createTask({
      clientId: client.id,
      title: "Completa",
      description: "  Detalhes  ",
      // Creation always stores not_started, whatever the caller asks for
      status: "in_progress",
      priority: "urgent",
      source: "agent",
      dueAt: "2027-03-01T15:00:00.000Z",
      activityTypeId: type.id,
      workstreamId: front.id,
      copyUrl: "https://exemplo.test/copy",
      kvUrl: "https://exemplo.test/kv",
      creativeUrl: "https://exemplo.test/criativo",
      landingPageUrl: "https://exemplo.test/lp",
    });
    expect(task).toMatchObject({
      description: "Detalhes",
      status: "not_started",
      priority: "urgent",
      source: "agent",
      activityTypeId: type.id,
      workstreamId: front.id,
      copyUrl: "https://exemplo.test/copy",
      kvUrl: "https://exemplo.test/kv",
      creativeUrl: "https://exemplo.test/criativo",
      landingPageUrl: "https://exemplo.test/lp",
    });
    expect(task.dueAt).toEqual(new Date("2027-03-01T15:00:00.000Z"));
  });

  it("rejects a missing or archived client", async () => {
    await expect(createTask({ clientId: randomUUID(), title: "Sem cliente" })).rejects.toMatchObject({
      code: "invalid_input",
      fieldErrors: { clientId: expect.any(String) },
    });

    const client = await newClient();
    await updateClient(client.id, { archived: true });
    await expect(createTask({ clientId: client.id, title: "Cliente arquivado" })).rejects.toMatchObject({
      code: "invalid_input",
      fieldErrors: { clientId: expect.any(String) },
    });
  });

  it.each([
    ["an empty title", { title: "   " }, "title"],
    ["a missing title", { title: undefined }, "title"],
    ["a malformed client id", { clientId: "cliente-1" }, "clientId"],
    ["a status outside the enum", { status: "blocked" }, "status"],
    ["a priority outside the enum", { priority: "max" }, "priority"],
    ["a source outside the enum", { source: "bot" }, "source"],
    ["an invalid due date", { dueAt: "amanhã" }, "dueAt"],
    ["a nonexistent calendar day", { dueAt: "2027-02-29T12:00:00.000Z" }, "dueAt"],
    ["a nonexistent calendar day with an offset", { dueAt: "2027-02-29T10:00:00-03:00" }, "dueAt"],
    ["a nonexistent calendar day in year 0099", { dueAt: "0099-02-29T12:00:00.000Z" }, "dueAt"],
    ["a due date in year 0000", { dueAt: "0000-12-01T12:00:00.000Z" }, "dueAt"],
    ["a leap day in year 0000", { dueAt: "0000-02-29T12:00:00.000Z" }, "dueAt"],
    ["a due date whose offset lands it in year 0000", { dueAt: "0001-01-01T00:00:00+01:00" }, "dueAt"],
    ["an unknown key", { code: "IN-1" }, "code"],
    ["a malformed assignee id", { assigneeId: "eu" }, "assigneeId"],
    ["a malformed activity type id", { activityTypeId: "design" }, "activityTypeId"],
    ["a malformed workstream id", { workstreamId: "varejo" }, "workstreamId"],
    ["a malformed parent id", { parentId: "mae" }, "parentId"],
    ["a link without http", { copyUrl: "ftp://exemplo.test/a" }, "copyUrl"],
    ["a link that is not a link", { kvUrl: "não é link" }, "kvUrl"],
    ["a link above 2048 characters", { creativeUrl: `https://exemplo.test/${"a".repeat(2040)}` }, "creativeUrl"],
  ])("rejects %s with a field error", async (_case, override, field) => {
    const client = await newClient();
    await expect(createTask({ clientId: client.id, title: "Tarefa", ...override })).rejects.toMatchObject({
      code: "invalid_input",
      fieldErrors: { [field]: expect.any(String) },
    });
  });

  it("accepts February 29 in a leap year", async () => {
    const client = await newClient();
    await expect(
      createTask({ clientId: client.id, title: "Bissexto", dueAt: "2028-02-29T12:00:00.000Z" }),
    ).resolves.toMatchObject({ dueAt: new Date("2028-02-29T12:00:00.000Z") });
  });

  it("accepts a year below 0100 and returns the exact date, on creation and on a fresh read", async () => {
    // Date.UTC shifts years 0-99 to 1900-1999, so the check compares the day as text instead; the deadline
    // column turns the database text into ISO before constructing the Date, for the same reason.
    const client = await newClient();
    const exact = new Date("0099-12-01T12:00:00.000Z");
    const fromText = await createTask({ clientId: client.id, title: "Texto 0099", dueAt: "0099-12-01T12:00:00.000Z" });
    const fromObject = await createTask({
      clientId: client.id,
      title: "Objeto 0099",
      dueAt: new Date("0099-12-01T12:00:00.000Z"),
    });
    expect(fromText.dueAt).toEqual(exact);
    expect(fromObject.dueAt).toEqual(exact);
    const reread = await getTask(fromText.id);
    expect(reread.dueAt).toEqual(exact);
    // The stored day agrees, read back as text straight from the database
    const stored = await getDb().db.execute(
      sql`SELECT to_char(due_at, 'YYYY-MM-DD') AS day FROM tasks WHERE id = ${fromText.id}`,
    );
    expect(stored.rows[0].day).toBe("0099-12-01");
  });

  it("rejects a due date in year 0000 as a Date object, in the due date field", async () => {
    const client = await newClient();
    await expect(
      createTask({ clientId: client.id, title: "Ano zero", dueAt: new Date("0000-12-01T12:00:00.000Z") }),
    ).rejects.toMatchObject({ code: "invalid_input", fieldErrors: { dueAt: expect.any(String) } });
  });

  it("rejects a non-object input", async () => {
    await expect(createTask("tarefa")).rejects.toMatchObject({ code: "invalid_input" });
  });

  it("rejects an assignee that does not exist", async () => {
    const client = await newClient();
    await expect(createTask({ clientId: client.id, title: "Tarefa", assigneeId: randomUUID() })).rejects.toMatchObject({
      code: "invalid_input",
      fieldErrors: { assigneeId: expect.any(String) },
    });
  });

  it("links an existing assignee and clears it when the user is deleted", async () => {
    const client = await newClient();
    const user = await fx.createUser();
    const task = await createTask({ clientId: client.id, title: "Com responsável", assigneeId: user.id });
    expect(task.assigneeId).toBe(user.id);

    await getDb().db.delete(users).where(eq(users.id, user.id));
    await expect(getTask(task.id)).resolves.toMatchObject({ id: task.id, assigneeId: null });
  });

  it("writes a created event in the same transaction", async () => {
    const client = await newClient();
    const task = await createTask({ clientId: client.id, title: "Com evento" });
    const events = await getDb().db.select().from(taskEvents).where(eq(taskEvents.taskId, task.id));
    expect(events.map((event) => event.kind)).toEqual(["created"]);
  });
});

describe("positions under concurrent writes", () => {
  it("gives distinct positions to tasks created at the same time in one status group", async () => {
    const client = await newClient();
    const created = await Promise.all(
      Array.from({ length: 10 }, (_, index) =>
        createTask({ clientId: client.id, title: `Paralela ${index}` }),
      ),
    );
    const positions = created.map((task) => task.position);
    expect(new Set(positions).size).toBe(positions.length);
  });

  it("gives distinct positions to tasks moved to the same status at the same time", async () => {
    const client = await newClient();
    const created = [];
    for (let index = 0; index < 6; index += 1) {
      created.push(await insertTaskRow({ clientId: client.id, title: `Mover ${index}`, status: "todo" }));
    }
    const moved = await Promise.all(created.map((task) => setTaskStatus(task.id, "in_progress")));
    const positions = moved.map((task) => task.position);
    expect(new Set(positions).size).toBe(positions.length);
  });

  it("serializes top-level positions across different clients until the first commit", async () => {
    const a = await newClient();
    const b = await newClient();
    const { db } = getDb();
    await db.transaction(async (txA) => {
      await createTask({ clientId: a.id, title: "Principal A" }, undefined, txA);
      const second = db.transaction(async (txB) => {
        await txB.execute(sql`set local lock_timeout = '500ms'`);
        await createTask({ clientId: b.id, title: "Principal B" }, undefined, txB);
      });
      await expect(second).rejects.toSatisfy((error) => pgErrorCode(error).code === "55P03");
    });
  });

  it("creates children for different clients without waiting for the other commit", async () => {
    const a = await newClient();
    const b = await newClient();
    const first = await createTask({ clientId: a.id, title: "Mãe A" });
    const second = await createTask({ clientId: b.id, title: "Mãe B" });
    const { db } = getDb();
    await db.transaction(async (txA) => {
      await createTask({ parentId: first.id, title: "Filha A" }, undefined, txA);
      // A holds all its locks until B commits. A shared lock would time out, not just run slower.
      await db.transaction(async (txB) => {
        await txB.execute(sql`set local lock_timeout = '1s'`);
        const child = await createTask({ parentId: second.id, title: "Filha B" }, undefined, txB);
        expect(child).toMatchObject({ clientId: b.id, parentId: second.id, position: 0 });
      });
    });
  });

  it("gives distinct positions to children added at the same time", async () => {
    const client = await newClient();
    const task = await createTask({ clientId: client.id, title: "Com filhas paralelas" });
    const added = await Promise.all(
      Array.from({ length: 8 }, (_, index) => createTask({ parentId: task.id, title: `Passo ${index}` })),
    );
    const positions = added.map((child) => child.position);
    expect(new Set(positions).size).toBe(positions.length);
  });
});

describe("client archiving during a write", () => {
  const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

  /** Holds a client row (SELECT ... FOR UPDATE) in an open transaction, like an archiving in progress. */
  async function holdClientRow(clientId: string): Promise<PoolClient> {
    const holder = await getDb().pool.connect();
    await holder.query("BEGIN");
    await holder.query("SELECT id FROM clients WHERE id = $1 FOR UPDATE", [clientId]);
    return holder;
  }

  async function releaseHolder(holder: PoolClient): Promise<void> {
    await holder.query("ROLLBACK").catch(() => undefined);
    holder.release();
  }

  it("rejects a task created while its client is being archived", async () => {
    const client = await newClient();
    const holder = await holdClientRow(client.id);
    try {
      // The write must wait for the client row instead of checking it beforehand...
      const pending = createTask({ clientId: client.id, title: "Durante o arquivamento" });
      const waited = await Promise.race([pending.then(
        () => "finished",
        () => "finished",
      ), sleep(300).then(() => "waiting")]);
      expect(waited).toBe("waiting");

      // ...so when the archiving lands first, the write sees an archived client and fails
      await holder.query("UPDATE clients SET archived_at = now() WHERE id = $1", [client.id]);
      await holder.query("COMMIT");
      await expect(pending).rejects.toMatchObject({
        code: "invalid_input",
        fieldErrors: { clientId: expect.any(String) },
      });
      expect(await listTasks({ clientId: client.id, includeArchivedClients: true })).toEqual([]);
    } finally {
      await releaseHolder(holder);
    }
  });

  it("rejects moving a task to a client archived during the move", async () => {
    const from = await newClient();
    const to = await newClient();
    const task = await createTask({ clientId: from.id, title: "Troca durante o arquivamento" });
    const holder = await holdClientRow(to.id);
    try {
      const pending = updateTask(task.id, { clientId: to.id });
      const waited = await Promise.race([pending.then(
        () => "finished",
        () => "finished",
      ), sleep(300).then(() => "waiting")]);
      expect(waited).toBe("waiting");

      await holder.query("UPDATE clients SET archived_at = now() WHERE id = $1", [to.id]);
      await holder.query("COMMIT");
      await expect(pending).rejects.toMatchObject({
        code: "invalid_input",
        fieldErrors: { clientId: expect.any(String) },
      });
      await expect(getTask(task.id)).resolves.toMatchObject({ id: task.id, clientId: from.id });
    } finally {
      await releaseHolder(holder);
    }
  });
});

describe("concurrent updates to one task", () => {
  const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

  it("decides the requested status after locking the task row", async () => {
    const client = await newClient();
    const type = await newType();
    const task = await createTask({ clientId: client.id, title: "Concorrente", description: "A", activityTypeId: type.id });
    // Another writer holds the task row, like an update that has not committed yet
    const holder = await getDb().pool.connect();
    await holder.query("BEGIN");
    await holder.query("SELECT id FROM tasks WHERE id = $1 FOR UPDATE", [task.id]);
    try {
      // The update waits for the row instead of reading the status beforehand...
      const pending = updateTask(task.id, { status: "briefing", description: "B" });
      const waited = await Promise.race([pending.then(
        () => "finished",
        () => "finished",
      ), sleep(300).then(() => "waiting")]);
      expect(waited).toBe("waiting");

      // ...so when the other writer moves the task first, the requested status still applies against the
      // status that landed (todo accepts a return to briefing)
      await holder.query("UPDATE tasks SET status = 'todo' WHERE id = $1", [task.id]);
      await holder.query("COMMIT");
      await expect(pending).resolves.toMatchObject({ status: "briefing", description: "B" });
      await expect(getTask(task.id)).resolves.toMatchObject({ status: "briefing", description: "B" });
    } finally {
      await holder.query("ROLLBACK").catch(() => undefined);
      holder.release();
    }
  });
});

describe("status and priority", () => {
  it("moves a task to the end of the new status group", async () => {
    const client = await newClient();
    const moving = await insertTaskRow({ clientId: client.id, title: "Muda de grupo", status: "todo" });
    const already = await insertTaskRow({ clientId: client.id, title: "Já fazendo", status: "in_progress" });
    const before = await maxPosition("in_progress");

    const moved = await setTaskStatus(moving.id, "in_progress");
    expect(moved.status).toBe("in_progress");
    expect(moved.position).toBeGreaterThan(already.position);
    expect(moved.position).toBeGreaterThan(before);
    expect(moved.updatedAt.getTime()).toBeGreaterThanOrEqual(moving.updatedAt.getTime());
  });

  it("keeps the position when the status does not change", async () => {
    const client = await newClient();
    const task = await createTask({ clientId: client.id, title: "Fica onde está" });
    await createTask({ clientId: client.id, title: "Outra" });
    await expect(setTaskStatus(task.id, "not_started")).resolves.toMatchObject({
      status: "not_started",
      position: task.position,
    });
  });

  it("changes the priority only", async () => {
    const client = await newClient();
    const task = await createTask({ clientId: client.id, title: "Prioridade" });
    await expect(setTaskPriority(task.id, "urgent")).resolves.toMatchObject({
      priority: "urgent",
      status: "not_started",
      position: task.position,
    });
  });

  it("rejects values outside the enums and missing tasks", async () => {
    const client = await newClient();
    const task = await createTask({ clientId: client.id, title: "Valores inválidos" });
    await expect(setTaskStatus(task.id, "blocked")).rejects.toMatchObject({
      code: "invalid_input",
      fieldErrors: { status: expect.any(String) },
    });
    await expect(setTaskPriority(task.id, "HIGH")).rejects.toMatchObject({
      code: "invalid_input",
      fieldErrors: { priority: expect.any(String) },
    });
    await expect(setTaskStatus(task.id, null)).rejects.toMatchObject({ code: "invalid_input" });
    await expect(setTaskStatus(randomUUID(), "done")).rejects.toMatchObject({ code: "not_found" });
    await expect(setTaskPriority("nao-e-uuid", "low")).rejects.toMatchObject({
      code: "invalid_input",
      fieldErrors: { id: expect.any(String) },
    });
    await expect(getTask(task.id)).resolves.toMatchObject({ status: "not_started", priority: "normal" });
  });
});

describe("updateTask", () => {
  it("updates only the given fields, trims the title and turns an empty description into null", async () => {
    const client = await newClient();
    const task = await createTask({ clientId: client.id, title: "Original", description: "Texto", priority: "high" });
    const updated = await updateTask(task.id, { title: "  Título novo  ", description: "   " });
    expect(updated).toMatchObject({ title: "Título novo", description: null, priority: "high", status: "not_started" });
  });

  it("accepts an ISO date string, a Date and null for dueAt", async () => {
    const client = await newClient();
    const task = await createTask({ clientId: client.id, title: "Prazo" });
    const iso = "2027-01-15T12:30:00.000Z";
    await expect(updateTask(task.id, { dueAt: iso })).resolves.toMatchObject({ dueAt: new Date(iso) });
    const date = new Date("2027-02-01T09:00:00.000Z");
    await expect(updateTask(task.id, { dueAt: date })).resolves.toMatchObject({ dueAt: date });
    await expect(updateTask(task.id, { dueAt: null })).resolves.toMatchObject({ dueAt: null });
  });

  it("moves a task to another active client but not to an archived one", async () => {
    const from = await newClient();
    const to = await newClient();
    const archived = await newClient();
    await updateClient(archived.id, { archived: true });
    const task = await createTask({ clientId: from.id, title: "Troca de cliente" });

    await expect(updateTask(task.id, { clientId: to.id })).resolves.toMatchObject({ clientId: to.id });
    await expect(updateTask(task.id, { clientId: archived.id })).rejects.toMatchObject({
      code: "invalid_input",
      fieldErrors: { clientId: expect.any(String) },
    });
  });

  it("returns the task unchanged for an empty update", async () => {
    const client = await newClient();
    const task = await createTask({ clientId: client.id, title: "Sem mudança" });
    await expect(updateTask(task.id, {})).resolves.toEqual(task);
  });

  it("rejects invalid input and missing tasks", async () => {
    const client = await newClient();
    const task = await createTask({ clientId: client.id, title: "Inválida" });
    await expect(updateTask(task.id, { title: "" })).rejects.toMatchObject({
      code: "invalid_input",
      fieldErrors: { title: expect.any(String) },
    });
    await expect(updateTask(task.id, { dueAt: "15/01/2027" })).rejects.toMatchObject({
      code: "invalid_input",
      fieldErrors: { dueAt: expect.any(String) },
    });
    await expect(updateTask(task.id, { number: 1 })).rejects.toMatchObject({
      code: "invalid_input",
      fieldErrors: { number: expect.any(String) },
    });
    await expect(updateTask(randomUUID(), { title: "Nada" })).rejects.toMatchObject({ code: "not_found" });
  });
});

describe("listTasks", () => {
  it("filters by client, by one status and by a list of statuses", async () => {
    const a = await newClient();
    const b = await newClient();
    const aTodo = await insertTaskRow({ clientId: a.id, title: "A a fazer", status: "todo" });
    const aDoing = await insertTaskRow({ clientId: a.id, title: "A fazendo", status: "in_progress" });
    const aDone = await insertTaskRow({ clientId: a.id, title: "A concluída", status: "done" });
    const bTodo = await insertTaskRow({ clientId: b.id, title: "B a fazer", status: "todo" });
    const own = [aTodo, aDoing, aDone, bTodo];

    // Every task of client A was created here, so the whole result can be compared
    expect((await listTasks({ clientId: a.id })).map((task) => task.id)).toEqual([aTodo.id, aDoing.id, aDone.id]);
    expect(ids(await listTasks({ status: "todo" }), own)).toEqual([aTodo.id, bTodo.id]);
    expect(ids(await listTasks({ status: ["todo", "done"] }), own)).toEqual([aTodo.id, bTodo.id, aDone.id]);
    expect((await listTasks({ clientId: b.id, status: "done" })).map((task) => task.id)).toEqual([]);
    expect(ids(await listTasks(), own)).toEqual([aTodo.id, bTodo.id, aDoing.id, aDone.id]);
  });

  it("orders by status, then position", async () => {
    const client = await newClient();
    const done = await insertTaskRow({ clientId: client.id, title: "Concluída", status: "done" });
    const todo1 = await insertTaskRow({ clientId: client.id, title: "A fazer 1", status: "todo" });
    const review = await insertTaskRow({ clientId: client.id, title: "Aprovação", status: "internal_review" });
    const todo2 = await insertTaskRow({ clientId: client.id, title: "A fazer 2", status: "todo" });
    const doing = await insertTaskRow({ clientId: client.id, title: "Fazendo", status: "in_progress" });
    const fresh = await createTask({ clientId: client.id, title: "Não iniciada" });

    const order = (await listTasks({ clientId: client.id })).map((task) => task.id);
    expect(order).toEqual([fresh.id, todo1.id, todo2.id, doing.id, review.id, done.id]);

    await setTaskStatus(todo1.id, "in_progress");
    const reordered = (await listTasks({ clientId: client.id })).map((task) => task.id);
    expect(reordered).toEqual([fresh.id, todo2.id, doing.id, todo1.id, review.id, done.id]);
  });

  it("searches title, description and code case-insensitively", async () => {
    const client = await newClient();
    const token = `Marcador${randomUUID().slice(0, 8)}`;
    const inTitle = await createTask({ clientId: client.id, title: `Ajustar ${token} no título` });
    const inDescription = await createTask({ clientId: client.id, title: "Outra", description: `Ver ${token}` });
    const other = await createTask({ clientId: client.id, title: "Sem marcador" });
    const own = [inTitle, inDescription, other];

    expect(ids(await listTasks({ search: token.toUpperCase() }), own)).toEqual([inTitle.id, inDescription.id]);
    expect(ids(await listTasks({ search: `  ${token.toLowerCase()}  ` }), own)).toEqual([inTitle.id, inDescription.id]);
    expect(ids(await listTasks({ clientId: client.id, search: other.code.toLowerCase() }), own)).toEqual([other.id]);
    // A blank search does not filter
    expect(ids(await listTasks({ clientId: client.id, search: "   " }), own)).toHaveLength(3);
  });

  it("treats % and _ in the search as literal characters", async () => {
    const client = await newClient();
    const percent = await createTask({ clientId: client.id, title: "Desconto de 50% na vitrine" });
    const digits = await createTask({ clientId: client.id, title: "Desconto de 500 na vitrine" });
    const underscore = await createTask({ clientId: client.id, title: "Arquivo banner_final" });
    const letter = await createTask({ clientId: client.id, title: "Arquivo bannerXfinal" });
    const backslash = await createTask({ clientId: client.id, title: "Pasta c:\\artes" });

    const search = async (text: string) =>
      (await listTasks({ clientId: client.id, search: text })).map((task) => task.id);
    expect(await search("50%")).toEqual([percent.id]);
    expect(await search("%")).toEqual([percent.id]);
    expect(await search("banner_final")).toEqual([underscore.id]);
    expect(await search("_")).toEqual([underscore.id]);
    expect(await search("\\")).toEqual([backslash.id]);
    expect(await search("bannerXfinal")).toEqual([letter.id]);
    expect(await search("500")).toEqual([digits.id]);
  });

  it("hides tasks of archived clients unless asked for them", async () => {
    const active = await newClient();
    const archived = await newClient();
    const visible = await createTask({ clientId: active.id, title: "Visível" });
    const hidden = await createTask({ clientId: archived.id, title: "Oculta" });
    await updateClient(archived.id, { archived: true });
    const own = [visible, hidden];

    expect(ids(await listTasks(), own)).toEqual([visible.id]);
    expect(await listTasks({ clientId: archived.id })).toEqual([]);
    expect(ids(await listTasks({ includeArchivedClients: true }), own)).toEqual([visible.id, hidden.id]);
  });

  it("lists only top-level tasks by default, and the children of one parent on request", async () => {
    const client = await newClient();
    const top = await createTask({ clientId: client.id, title: "Mãe" });
    const child = await createTask({ parentId: top.id, title: "Filha" });

    expect((await listTasks({ clientId: client.id })).map((task) => task.id)).toEqual([top.id]);
    expect((await listTasks({ parentId: top.id })).map((task) => task.id)).toEqual([child.id]);
    expect((await listTasks({ parentId: null })).map((task) => task.id)).toContain(top.id);
  });

  it("filters by workstream", async () => {
    const client = await newClient();
    const varejo = await createWorkstream({ clientId: client.id, name: "Varejo" });
    const atacado = await createWorkstream({ clientId: client.id, name: "Atacado" });
    const inVarejo = await createTask({ clientId: client.id, title: "Na frente", workstreamId: varejo.id });
    await createTask({ clientId: client.id, title: "Outra frente", workstreamId: atacado.id });
    await createTask({ clientId: client.id, title: "Sem frente" });

    expect((await listTasks({ workstreamId: varejo.id })).map((task) => task.id)).toEqual([inVarejo.id]);
  });

  it.each([
    ["an unknown key", { cliente: "x" }, "cliente"],
    ["a status outside the enum", { status: "blocked" }, "status"],
    ["an empty status list", { status: [] }, "status"],
    ["a list with an invalid status", { status: ["todo", "blocked"] }, "status"],
    ["a malformed client id", { clientId: "demo" }, "clientId"],
    ["a malformed workstream id", { workstreamId: "varejo" }, "workstreamId"],
    ["a malformed parent id", { parentId: "mae" }, "parentId"],
    ["a non-boolean includeArchivedClients", { includeArchivedClients: "sim" }, "includeArchivedClients"],
    ["a non-text search", { search: 42 }, "search"],
  ])("rejects a filter with %s", async (_case, filter, field) => {
    await expect(listTasks(filter)).rejects.toMatchObject({
      code: "invalid_input",
      fieldErrors: { [field]: expect.any(String) },
    });
  });

  it("returns each task with its client, type, front and children, but no events", async () => {
    const client = await newClient();
    const type = await newType();
    const front = await createWorkstream({ clientId: client.id, name: "Varejo" });
    const task = await createTask({ clientId: client.id, title: "Com detalhes", activityTypeId: type.id, workstreamId: front.id });
    const child = await createTask({ parentId: task.id, title: "Entrega" });
    const [listed] = await listTasks({ clientId: client.id });
    expect(listed.client).toEqual({ id: client.id, name: client.name, slug: client.slug, healthStatus: "ok" });
    expect(listed.activityType).toMatchObject({ id: type.id, name: type.name });
    expect(listed.workstream).toEqual({ id: front.id, name: front.name });
    expect(listed.children.map((entry) => entry.id)).toEqual([child.id]);
    expect(listed.derivedStatus).toBeNull();
    // The list never loads the history: the editor reads one task's activity on demand.
    expect(listed.events).toEqual([]);
    expect(task).toMatchObject({ id: listed.id });
  });
});

describe("getCompanionSummary", () => {
  // Noon on June 10 in São Paulo (UTC-3): fixes "today" for the assertions below
  const NOW = new Date("2026-06-10T15:00:00.000Z");

  it("returns the open count with only the first deadline warnings, in São Paulo days", async () => {
    const client = await newClient();
    const make = (
      title: string,
      dueAt: string | null,
      priority: "normal" | "high" | "urgent" = "normal",
      status: "todo" | "done" = "todo",
    ) =>
      insertTaskRow({
        clientId: client.id,
        title,
        description: "Descrição longa que não viaja ao painel",
        dueAt,
        priority,
        status,
      });

    const overdueUrgent = await make("Atrasada urgente", "2026-06-08T15:00:00.000Z", "urgent");
    const overdue = await make("Atrasada", "2026-06-09T15:00:00.000Z");
    // June 9, 23:59 in São Paulo (June 10 in UTC): still overdue
    const boundaryOverdue = await make("Limite atrasada", "2026-06-10T02:59:00.000Z");
    const todayUrgent = await make("Urgente de hoje", "2026-06-10T14:00:00.000Z", "urgent");
    // June 10, 23:00 in São Paulo (June 11 in UTC): still today
    const boundaryToday = await make("Limite hoje urgente", "2026-06-11T02:00:00.000Z", "urgent");
    await make("Hoje sem urgência", "2026-06-10T14:00:00.000Z", "high");
    await make("Amanhã urgente", "2026-06-11T15:00:00.000Z", "urgent");
    await make("Sem prazo urgente", null, "urgent");
    await make("Concluída atrasada", "2026-06-01T15:00:00.000Z", "normal", "done");

    const archived = await newClient();
    const archivedOverdue = await createTask({
      clientId: archived.id,
      title: "Arquivada atrasada",
      dueAt: "2026-06-01T15:00:00.000Z",
    });
    await updateClient(archived.id, { archived: true });

    const summary = await getCompanionSummary(NOW, 10);
    // Other suites create tasks in the same database, so only our own warnings are compared exactly
    const own = summary.warnings.filter((warning) => warning.clientName.startsWith(fx.run));
    expect(own.map((warning) => warning.id)).toEqual([
      overdueUrgent.id,
      overdue.id,
      boundaryOverdue.id,
      todayUrgent.id,
      boundaryToday.id,
    ]);
    expect(own.map((warning) => warning.state)).toEqual(["overdue", "overdue", "overdue", "today", "today"]);
    expect(own[0]).toMatchObject({ code: overdueUrgent.code, title: "Atrasada urgente", clientName: client.name });
    expect(own[0]?.dueAt).toEqual(new Date("2026-06-08T15:00:00.000Z"));
    // The panel payload carries no description and no children
    expect(Object.keys(own[0]!).sort()).toEqual(["clientName", "code", "dueAt", "id", "state", "title"]);
    expect(own.map((warning) => warning.id)).not.toContain(archivedOverdue.id);

    const paged = await getCompanionSummary(NOW);
    expect(paged.warnings.length).toBeLessThanOrEqual(3);
    expect(paged.warningCount).toBeGreaterThanOrEqual(5);
    expect(paged.openTaskCount).toBeGreaterThanOrEqual(8);
    expect(paged.openRootTaskCount).toBeGreaterThanOrEqual(8);
    expect(paged.openRootTaskCount).toBeLessThanOrEqual(paged.openTaskCount);

    await insertTaskRow({
      clientId: client.id,
      parentId: overdue.id,
      title: "Filha aberta",
      status: "todo",
    });
    const withChild = await getCompanionSummary(NOW);
    expect(withChild.openTaskCount).toBeGreaterThan(withChild.openRootTaskCount!);
  });

  it("pages and filters deadline warnings deterministically by all, overdue, and today", async () => {
    const client = await newClient();
    const sameDue = "2026-06-08T15:00:00.000Z";
    const overdueA = await insertTaskRow({ clientId: client.id, title: "Atrasada A", dueAt: sameDue });
    const overdueB = await insertTaskRow({ clientId: client.id, title: "Atrasada B", dueAt: sameDue });
    const todayUrgent = await insertTaskRow({
      clientId: client.id,
      title: "Urgente hoje",
      dueAt: "2026-06-10T14:00:00.000Z",
      priority: "urgent",
    });
    const todayNormal = await insertTaskRow({
      clientId: client.id,
      title: "Normal hoje",
      dueAt: "2026-06-10T14:00:00.000Z",
      priority: "normal",
    });

    const first = await listDeadlineWarningsPage({ filter: "all", limit: 1, offset: 0 }, NOW);
    const second = await listDeadlineWarningsPage({ filter: "all", limit: 1, offset: 1 }, NOW);
    expect(first.warnings).toHaveLength(1);
    expect(first.hasMore).toBe(true);
    expect(first.total).toBeGreaterThanOrEqual(3);
    expect(second.warnings).toHaveLength(1);
    expect(second.warnings[0]?.id).not.toBe(first.warnings[0]?.id);

    const overduePage = await listDeadlineWarningsPage({ filter: "overdue", limit: 100, offset: 0 }, NOW);
    expect(overduePage.warnings.every((warning) => warning.state === "overdue")).toBe(true);
    const overdueIds = overduePage.warnings.map((warning) => warning.id);
    expect(overdueIds).toEqual(expect.arrayContaining([overdueA.id, overdueB.id]));
    const posA = overdueIds.indexOf(overdueA.id);
    const posB = overdueIds.indexOf(overdueB.id);
    expect(overdueA.id < overdueB.id ? posA < posB : posB < posA).toBe(true);
    expect(overdueIds).not.toContain(todayUrgent.id);
    expect(overdueIds).not.toContain(todayNormal.id);

    const todayPage = await listDeadlineWarningsPage({ filter: "today", limit: 100, offset: 0 }, NOW);
    expect(todayPage.warnings.every((warning) => warning.state === "today")).toBe(true);
    const todayIds = todayPage.warnings.map((warning) => warning.id);
    expect(todayIds).toContain(todayUrgent.id);
    expect(todayIds).not.toContain(overdueA.id);
    expect(todayIds).not.toContain(todayNormal.id);

    await expect(listDeadlineWarningsPage({ filter: "done" }, NOW)).rejects.toThrow();
    await expect(listDeadlineWarningsPage({ limit: 0 }, NOW)).rejects.toThrow();
  });
});

describe("getTask and deleteTask", () => {
  it("returns a task with its client and ordered children", async () => {
    const client = await newClient();
    const task = await createTask({ clientId: client.id, title: "Detalhe" });
    const first = await createTask({ parentId: task.id, title: "Primeira" });
    const second = await createTask({ parentId: task.id, title: "Segunda" });

    const found = await getTask(task.id);
    expect(found).toMatchObject({ ...task, updatedAt: expect.any(Date) });
    expect(found.client).toEqual({ id: client.id, name: client.name, slug: client.slug, healthStatus: client.healthStatus });
    expect(found.children.map((child) => child.id)).toEqual([first.id, second.id]);
  });

  it("reports missing and malformed ids", async () => {
    await expect(getTask(randomUUID())).rejects.toMatchObject({ code: "not_found" });
    await expect(getTask("IN-101")).rejects.toMatchObject({ code: "invalid_input" });
  });

  it("deletes a task once and reports not_found the second time", async () => {
    const client = await newClient();
    const task = await createTask({ clientId: client.id, title: "Apagar" });
    await deleteTask(task.id);
    await expect(getTask(task.id)).rejects.toMatchObject({ code: "not_found" });
    await expect(deleteTask(task.id)).rejects.toMatchObject({ code: "not_found" });
  });

  it("deletes the children and the events with their task (cascade)", async () => {
    const client = await newClient();
    const task = await createTask({ clientId: client.id, title: "Mãe" });
    const child = await createTask({ parentId: task.id, title: "Filha" });
    const { db } = getDb();
    const countChildren = async () => (await db.select().from(tasks).where(eq(tasks.parentId, task.id))).length;
    const countEvents = async () =>
      (await db.select().from(taskEvents).where(eq(taskEvents.taskId, child.id))).length;
    expect(await countChildren()).toBe(1);
    expect(await countEvents()).toBe(1);

    await deleteTask(task.id);
    expect(await countChildren()).toBe(0);
    expect(await countEvents()).toBe(0);
  });
});
