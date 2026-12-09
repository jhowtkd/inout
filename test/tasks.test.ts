import { randomUUID } from "node:crypto";
import { eq, max, sql } from "drizzle-orm";
import type { PoolClient } from "pg";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { closeSharedDb, getDb } from "@/db/client";
import { subtasks, tasks, users } from "@/db/schema";
import {
  createClient,
  createSubtask,
  createTask,
  deleteSubtask,
  deleteTask,
  getCompanionSummary,
  getTask,
  listSubtasks,
  listTasks,
  setTaskPriority,
  setTaskStatus,
  updateClient,
  updateSubtask,
  updateTask,
  type TaskStatus,
  type TaskWithDetails,
} from "@/data";
import { createFixtures } from "./fixtures";

const fx = createFixtures();

afterEach(() => fx.cleanup());
afterAll(() => closeSharedDb());

function newClient() {
  return createClient({ name: fx.name(), slug: fx.slug() });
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
      status: "todo",
      priority: "normal",
      dueAt: null,
      assigneeId: null,
    });
    expect(task.number).toBeGreaterThanOrEqual(101);
    expect(task.code).toBe(`IN-${task.number}`);
  });

  it("places a new task at the end of its status group", async () => {
    const client = await newClient();
    // Positions only grow, so the new task lands above every position that existed before it
    const before = await maxPosition("review");
    const first = await createTask({ clientId: client.id, title: "Primeira", status: "review" });
    const second = await createTask({ clientId: client.id, title: "Segunda", status: "review" });
    expect(first.position).toBeGreaterThan(before);
    expect(second.position).toBeGreaterThan(first.position);
  });

  it("accepts every optional field", async () => {
    const client = await newClient();
    const task = await createTask({
      clientId: client.id,
      title: "Completa",
      description: "  Detalhes  ",
      status: "in_progress",
      priority: "urgent",
      dueAt: "2027-03-01T15:00:00.000Z",
    });
    expect(task).toMatchObject({ description: "Detalhes", status: "in_progress", priority: "urgent" });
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
    ["an invalid due date", { dueAt: "amanhã" }, "dueAt"],
    ["a nonexistent calendar day", { dueAt: "2027-02-29T12:00:00.000Z" }, "dueAt"],
    ["a nonexistent calendar day with an offset", { dueAt: "2027-02-29T10:00:00-03:00" }, "dueAt"],
    ["a nonexistent calendar day in year 0099", { dueAt: "0099-02-29T12:00:00.000Z" }, "dueAt"],
    ["a due date in year 0000", { dueAt: "0000-12-01T12:00:00.000Z" }, "dueAt"],
    ["a leap day in year 0000", { dueAt: "0000-02-29T12:00:00.000Z" }, "dueAt"],
    ["a due date whose offset lands it in year 0000", { dueAt: "0001-01-01T00:00:00+01:00" }, "dueAt"],
    ["an unknown key", { code: "IN-1" }, "code"],
    ["a malformed assignee id", { assigneeId: "eu" }, "assigneeId"],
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
});

describe("positions under concurrent writes", () => {
  it("gives distinct positions to tasks created at the same time in one status group", async () => {
    const client = await newClient();
    const created = await Promise.all(
      Array.from({ length: 10 }, (_, index) => createTask({ clientId: client.id, title: `Paralela ${index}`, status: "review" })),
    );
    const positions = created.map((task) => task.position);
    expect(new Set(positions).size).toBe(positions.length);
  });

  it("gives distinct positions to tasks moved to the same status at the same time", async () => {
    const client = await newClient();
    const created = [];
    for (let index = 0; index < 6; index += 1) created.push(await createTask({ clientId: client.id, title: `Mover ${index}` }));
    const moved = await Promise.all(created.map((task) => setTaskStatus(task.id, "in_progress")));
    const positions = moved.map((task) => task.position);
    expect(new Set(positions).size).toBe(positions.length);
  });

  it("numbers subtasks added at the same time 0..n-1", async () => {
    const client = await newClient();
    const task = await createTask({ clientId: client.id, title: "Com subtarefas paralelas" });
    const added = await Promise.all(
      Array.from({ length: 8 }, (_, index) => createSubtask({ taskId: task.id, label: `Passo ${index}` })),
    );
    expect(added.map((subtask) => subtask.position).sort((a, b) => a - b)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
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
    const task = await createTask({ clientId: client.id, title: "Concorrente", description: "A" });
    // Another writer holds the task row, like an update that has not committed yet
    const holder = await getDb().pool.connect();
    await holder.query("BEGIN");
    await holder.query("SELECT id FROM tasks WHERE id = $1 FOR UPDATE", [task.id]);
    try {
      // The update waits for the row instead of reading the status beforehand...
      const pending = updateTask(task.id, { status: "todo", description: "B" });
      const waited = await Promise.race([pending.then(
        () => "finished",
        () => "finished",
      ), sleep(300).then(() => "waiting")]);
      expect(waited).toBe("waiting");

      // ...so when the other writer moves the task first, the requested status still applies
      await holder.query("UPDATE tasks SET status = 'done' WHERE id = $1", [task.id]);
      await holder.query("COMMIT");
      await expect(pending).resolves.toMatchObject({ status: "todo", description: "B" });
      await expect(getTask(task.id)).resolves.toMatchObject({ status: "todo", description: "B" });
    } finally {
      await holder.query("ROLLBACK").catch(() => undefined);
      holder.release();
    }
  });
});

describe("status and priority", () => {
  it("moves a task to the end of the new status group", async () => {
    const client = await newClient();
    const moving = await createTask({ clientId: client.id, title: "Muda de grupo" });
    const already = await createTask({ clientId: client.id, title: "Já em revisão", status: "review" });
    const before = await maxPosition("review");

    const moved = await setTaskStatus(moving.id, "review");
    expect(moved.status).toBe("review");
    expect(moved.position).toBeGreaterThan(already.position);
    expect(moved.position).toBeGreaterThan(before);
    expect(moved.updatedAt.getTime()).toBeGreaterThanOrEqual(moving.updatedAt.getTime());
  });

  it("keeps the position when the status does not change", async () => {
    const client = await newClient();
    const task = await createTask({ clientId: client.id, title: "Fica onde está" });
    await createTask({ clientId: client.id, title: "Outra" });
    await expect(setTaskStatus(task.id, "todo")).resolves.toMatchObject({ status: "todo", position: task.position });
  });

  it("changes the priority only", async () => {
    const client = await newClient();
    const task = await createTask({ clientId: client.id, title: "Prioridade" });
    await expect(setTaskPriority(task.id, "urgent")).resolves.toMatchObject({
      priority: "urgent",
      status: "todo",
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
    await expect(getTask(task.id)).resolves.toMatchObject({ status: "todo", priority: "normal" });
  });
});

describe("updateTask", () => {
  it("updates only the given fields, trims the title and turns an empty description into null", async () => {
    const client = await newClient();
    const task = await createTask({ clientId: client.id, title: "Original", description: "Texto", priority: "high" });
    const updated = await updateTask(task.id, { title: "  Título novo  ", description: "   " });
    expect(updated).toMatchObject({ title: "Título novo", description: null, priority: "high", status: "todo" });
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
    const aTodo = await createTask({ clientId: a.id, title: "A a fazer" });
    const aDoing = await createTask({ clientId: a.id, title: "A em andamento", status: "in_progress" });
    const aDone = await createTask({ clientId: a.id, title: "A concluída", status: "done" });
    const bTodo = await createTask({ clientId: b.id, title: "B a fazer" });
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
    const done = await createTask({ clientId: client.id, title: "Concluída", status: "done" });
    const todo1 = await createTask({ clientId: client.id, title: "A fazer 1" });
    const review = await createTask({ clientId: client.id, title: "Revisão", status: "review" });
    const todo2 = await createTask({ clientId: client.id, title: "A fazer 2" });
    const doing = await createTask({ clientId: client.id, title: "Em andamento", status: "in_progress" });

    const order = (await listTasks({ clientId: client.id })).map((task) => task.id);
    expect(order).toEqual([todo1.id, todo2.id, doing.id, review.id, done.id]);

    await setTaskStatus(todo1.id, "review");
    const reordered = (await listTasks({ clientId: client.id })).map((task) => task.id);
    expect(reordered).toEqual([todo2.id, doing.id, review.id, todo1.id, done.id]);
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

  it.each([
    ["an unknown key", { cliente: "x" }, "cliente"],
    ["a status outside the enum", { status: "blocked" }, "status"],
    ["an empty status list", { status: [] }, "status"],
    ["a list with an invalid status", { status: ["todo", "blocked"] }, "status"],
    ["a malformed client id", { clientId: "demo" }, "clientId"],
    ["a non-boolean includeArchivedClients", { includeArchivedClients: "sim" }, "includeArchivedClients"],
    ["a non-text search", { search: 42 }, "search"],
  ])("rejects a filter with %s", async (_case, filter, field) => {
    await expect(listTasks(filter)).rejects.toMatchObject({
      code: "invalid_input",
      fieldErrors: { [field]: expect.any(String) },
    });
  });

  it("returns each task with its client and subtasks", async () => {
    const client = await newClient();
    const task = await createTask({ clientId: client.id, title: "Com detalhes" });
    const subtask = await createSubtask({ taskId: task.id, label: "Passo" });
    const [listed] = await listTasks({ clientId: client.id });
    expect(listed.client).toEqual({ id: client.id, name: client.name, slug: client.slug, healthStatus: "ok" });
    expect(listed.subtasks).toEqual([subtask]);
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
      createTask({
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
    // The panel payload carries no description and no subtasks
    expect(Object.keys(own[0]!).sort()).toEqual(["clientName", "code", "dueAt", "id", "state", "title"]);
    expect(own.map((warning) => warning.id)).not.toContain(archivedOverdue.id);

    const paged = await getCompanionSummary(NOW);
    expect(paged.warnings.length).toBeLessThanOrEqual(3);
    expect(paged.warningCount).toBeGreaterThanOrEqual(5);
    expect(paged.openTaskCount).toBeGreaterThanOrEqual(8);
  });
});

describe("getTask and deleteTask", () => {
  it("returns a task with its client and ordered subtasks", async () => {
    const client = await newClient();
    const task = await createTask({ clientId: client.id, title: "Detalhe" });
    const first = await createSubtask({ taskId: task.id, label: "Primeiro" });
    const second = await createSubtask({ taskId: task.id, label: "Segundo" });

    const found = await getTask(task.id);
    expect(found).toMatchObject({ ...task, updatedAt: expect.any(Date) });
    expect(found.client).toEqual({ id: client.id, name: client.name, slug: client.slug, healthStatus: client.healthStatus });
    expect(found.subtasks.map((subtask) => subtask.id)).toEqual([first.id, second.id]);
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
});

describe("subtasks", () => {
  async function newTask() {
    const client = await newClient();
    return createTask({ clientId: client.id, title: "Tarefa com subtarefas" });
  }

  it("adds subtasks at the end with manual as the default source", async () => {
    const task = await newTask();
    const first = await createSubtask({ taskId: task.id, label: "  Aprovar texto  " });
    const second = await createSubtask({ taskId: task.id, label: "Conferir pixel", source: "agent" });
    const third = await createSubtask({ taskId: task.id, label: "Publicar" });

    expect(first).toMatchObject({ taskId: task.id, label: "Aprovar texto", done: false, source: "manual", position: 0 });
    expect(second).toMatchObject({ source: "agent", position: 1 });
    expect(third).toMatchObject({ source: "manual", position: 2 });
    await expect(listSubtasks(task.id)).resolves.toEqual([first, second, third]);
  });

  it("updates the label and done, and keeps the subtask for an empty update", async () => {
    const task = await newTask();
    const subtask = await createSubtask({ taskId: task.id, label: "Rascunho" });
    await expect(updateSubtask(subtask.id, { label: "  Final  " })).resolves.toMatchObject({ label: "Final", done: false });
    await expect(updateSubtask(subtask.id, { done: true })).resolves.toMatchObject({ label: "Final", done: true });
    await expect(updateSubtask(subtask.id, {})).resolves.toMatchObject({ label: "Final", done: true });
  });

  it("writes the desired done state, so two tabs checking the same subtask both leave it done", async () => {
    const task = await newTask();
    const subtask = await createSubtask({ taskId: task.id, label: "Concluir" });
    expect(subtask.done).toBe(false);
    await expect(updateSubtask(subtask.id, { done: true })).resolves.toMatchObject({ done: true });
    await expect(updateSubtask(subtask.id, { done: true })).resolves.toMatchObject({ done: true });
    await expect(updateSubtask(subtask.id, { done: false })).resolves.toMatchObject({ done: false });
    await expect(updateSubtask(subtask.id, { done: false })).resolves.toMatchObject({ done: false });
  });

  it("deletes a subtask once and reports not_found the second time", async () => {
    const task = await newTask();
    const kept = await createSubtask({ taskId: task.id, label: "Fica" });
    const removed = await createSubtask({ taskId: task.id, label: "Sai" });
    await deleteSubtask(removed.id);
    await expect(listSubtasks(task.id)).resolves.toEqual([kept]);
    await expect(deleteSubtask(removed.id)).rejects.toMatchObject({ code: "not_found" });
    await expect(updateSubtask(removed.id, { done: true })).rejects.toMatchObject({ code: "not_found" });
  });

  it("rejects invalid input", async () => {
    const task = await newTask();
    await expect(createSubtask({ taskId: task.id, label: "  " })).rejects.toMatchObject({
      code: "invalid_input",
      fieldErrors: { label: expect.any(String) },
    });
    await expect(createSubtask({ taskId: task.id, label: "Origem", source: "bot" })).rejects.toMatchObject({
      code: "invalid_input",
      fieldErrors: { source: expect.any(String) },
    });
    await expect(createSubtask({ taskId: "x", label: "Sem tarefa" })).rejects.toMatchObject({
      code: "invalid_input",
      fieldErrors: { taskId: expect.any(String) },
    });
    const subtask = await createSubtask({ taskId: task.id, label: "Válida" });
    await expect(updateSubtask(subtask.id, { label: "" })).rejects.toMatchObject({
      code: "invalid_input",
      fieldErrors: { label: expect.any(String) },
    });
    await expect(updateSubtask(subtask.id, { done: "sim" })).rejects.toMatchObject({
      code: "invalid_input",
      fieldErrors: { done: expect.any(String) },
    });
    await expect(updateSubtask(subtask.id, { position: 3 })).rejects.toMatchObject({
      code: "invalid_input",
      fieldErrors: { position: expect.any(String) },
    });
    await expect(listSubtasks(task.id)).resolves.toEqual([subtask]);
  });

  it("reports a missing task as not_found", async () => {
    await expect(createSubtask({ taskId: randomUUID(), label: "Órfã" })).rejects.toMatchObject({ code: "not_found" });
    await expect(listSubtasks(randomUUID())).resolves.toEqual([]);
  });

  it("deletes the subtasks with their task (cascade)", async () => {
    const task = await newTask();
    await createSubtask({ taskId: task.id, label: "Um" });
    await createSubtask({ taskId: task.id, label: "Dois", source: "agent" });
    const { db } = getDb();
    const countSubtasks = async () => (await db.select().from(subtasks).where(eq(subtasks.taskId, task.id))).length;
    expect(await countSubtasks()).toBe(2);

    await deleteTask(task.id);
    expect(await countSubtasks()).toBe(0);
  });
});
