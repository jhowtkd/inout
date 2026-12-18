// Round-2 reproductions of review-nucleo-fluxo-r1 (data layer): each test fails on the round-1 code
// and passes once the finding is fixed. Finding 16 is the exception: the code is already atomic, so the
// new test passes before and after; its teeth were proven against a deliberately split write (see report).
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { eq, sql } from "drizzle-orm";
import type { PoolClient } from "pg";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { setUserRole } from "@/auth/role";
import { closeSharedDb, getDb } from "@/db/client";
import { taskEvents, tasks, users } from "@/db/schema";
import {
  createActivityType,
  createClient,
  createTask,
  createWorkstream,
  getCompanionSummary,
  getTask,
  listClients,
  listTaskEvents,
  listWorkspaceTaskGroups,
  updateTask,
} from "@/data";
import { createFixtures } from "./fixtures";

const fx = createFixtures();

afterEach(() => fx.cleanup());
afterAll(() => closeSharedDb());

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function newClient() {
  return createClient({ name: fx.name(), slug: fx.slug() });
}

function newType(override: Record<string, unknown> = {}) {
  return createActivityType({ name: fx.name("Tipo"), area: "creative", ...override });
}

async function holdRow(table: "tasks" | "clients", id: string): Promise<PoolClient> {
  const holder = await getDb().pool.connect();
  await holder.query("BEGIN");
  await holder.query(`SELECT id FROM ${table} WHERE id = $1 FOR UPDATE`, [id]);
  return holder;
}

async function releaseHolder(holder: PoolClient): Promise<void> {
  await holder.query("ROLLBACK").catch(() => undefined);
  holder.release();
}

async function roleOf(userId: string) {
  const [row] = await getDb().db.select({ role: users.role }).from(users).where(eq(users.id, userId));
  return row?.role;
}

describe("finding 1: user:role with a recycled e-mail", () => {
  it("changes nothing and names the accounts when the e-mail matches more than one", async () => {
    const email = `${fx.run}-reciclado@example.test`;
    const [oldAccount, newAccount] = await getDb()
      .db.insert(users)
      .values([
        { email, googleSub: `sub-antiga-${fx.run}` },
        { email, googleSub: `sub-nova-${fx.run}` },
      ])
      .returning({ id: users.id, googleSub: users.googleSub });
    await expect(setUserRole(email, "admin")).rejects.toMatchObject({ code: "invalid_input" });
    // Neither account changed.
    expect(await roleOf(oldAccount.id)).toBe("member");
    expect(await roleOf(newAccount.id)).toBe("member");
    // The error lists the accounts (id and google_sub) so the operator can pick one, and nothing else.
    try {
      await setUserRole(email, "admin");
      expect.unreachable();
    } catch (error) {
      expect(error).toMatchObject({ code: "invalid_input" });
      const message = (error as { message: string }).message;
      expect(message).toContain(oldAccount.id);
      expect(message).toContain(oldAccount.googleSub!);
      expect(message).toContain(newAccount.id);
      expect(message).toContain(newAccount.googleSub!);
      expect(message).not.toContain("@example.test");
    }
  });

  it("changes only the account chosen with --sub", async () => {
    const email = `${fx.run}-escolha@example.test`;
    const [first, second] = await getDb()
      .db.insert(users)
      .values([{ email, googleSub: `sub-1-${fx.run}` }, { email, googleSub: `sub-2-${fx.run}` }])
      .returning({ id: users.id, googleSub: users.googleSub });
    await expect(setUserRole(email, "admin", { sub: second.googleSub! })).resolves.toMatchObject({ usersFound: 1 });
    expect(await roleOf(first.id)).toBe("member");
    expect(await roleOf(second.id)).toBe("admin");
  });
});

describe("finding 2: nucleo_fluxo migration locks before copying", () => {
  it("locks the legacy tables before copying the checklist, in the same transaction", async () => {
    const sqlText = await readFile(join(process.cwd(), "drizzle", "0003_nucleo_fluxo.sql"), "utf8");
    const lockSubtasks = sqlText.indexOf("LOCK TABLE");
    const copy = sqlText.indexOf('INSERT INTO "tasks"');
    expect(lockSubtasks).toBeGreaterThanOrEqual(0);
    expect(copy).toBeGreaterThan(0);
    expect(lockSubtasks).toBeLessThan(copy);
    expect(sqlText.slice(0, copy)).toContain("subtasks");
    expect(sqlText.slice(0, copy)).toContain("ACCESS EXCLUSIVE");
  });
});

describe("finding 3: child creation racing a front move", () => {
  it("keeps the new step on the moved client and front, never past the second level", async () => {
    const a = await newClient();
    const b = await newClient();
    const from = await createWorkstream({ clientId: a.id, name: "Origem" });
    const to = await createWorkstream({ clientId: b.id, name: "Destino" });
    const campaign = await createTask({ clientId: a.id, title: "Campanha", workstreamId: from.id });
    const delivery = await createTask({ parentId: campaign.id, title: "Entrega" });
    const otherTop = await createTask({ clientId: b.id, title: "Outra campanha", workstreamId: to.id });

    // The delivery row stays held while both writers queue on it: the creation queues first (it only
    // needs the delivery), the move queues behind it (it reaches the delivery after listing the family).
    // When the row is released, the creation commits first and the move must see the step it just gained.
    const holder = await holdRow("tasks", delivery.id);
    try {
      const creating = createTask({ parentId: delivery.id, title: "Etapa" });
      await sleep(200);
      // Moving the campaign under another top task in another client: the step would land on level 3.
      const moving = updateTask(campaign.id, { parentId: otherTop.id });
      await sleep(200);
      await holder.query("ROLLBACK");
      const [created, moved] = await Promise.allSettled([creating, moving]);
      expect(created.status).toBe("fulfilled");
      const stepId = (created as PromiseFulfilledResult<{ id: string }>).value.id;
      if (moved.status === "fulfilled") {
        // The move landed: then the step followed it (same client and front, at most level 2).
        const step = await getTask(stepId);
        expect(step.clientId).toBe(b.id);
        expect(step.workstreamId).toBe(to.id);
        const ancestors = await getDb().db.execute<{ id: string }>(sql`
          with recursive chain(id, parent_id, depth) as (
            select ${tasks.id}, ${tasks.parentId}, 0 from ${tasks} where ${tasks.id} = ${stepId}
            union all
            select ${tasks.id}, ${tasks.parentId}, chain.depth + 1
            from ${tasks} join chain on ${tasks.id} = chain.parent_id
          ) select id from chain where depth > 0 order by depth`);
        expect(ancestors.rows.length).toBeLessThanOrEqual(2);
      } else {
        // Or the move was refused (the step would sit on level 3): then nothing moved.
        expect((moved as PromiseRejectedResult).reason).toMatchObject({ code: "invalid_input" });
        await expect(getTask(campaign.id)).resolves.toMatchObject({ parentId: null, clientId: a.id });
        await expect(getTask(stepId)).resolves.toMatchObject({ clientId: a.id, workstreamId: from.id });
      }
    } finally {
      await releaseHolder(holder);
    }
  });
});

describe("finding 5: creation and move lock in the same order", () => {
  it("never deadlocks when a child is created while its mother moves fronts", async () => {
    const client = await newClient();
    const from = await createWorkstream({ clientId: client.id, name: "Origem" });
    const to = await createWorkstream({ clientId: client.id, name: "Destino" });
    const mother = await createTask({ clientId: client.id, title: "Mãe", workstreamId: from.id });

    // Each writer queues on a different row first (creation on the mother, move on the client), then each
    // needs the other's row: opposite lock orders would deadlock here (Postgres 40P01).
    const motherHolder = await holdRow("tasks", mother.id);
    const clientHolder = await holdRow("clients", client.id);
    try {
      const creating = createTask({ parentId: mother.id, title: "Filha" });
      await sleep(200);
      const moving = updateTask(mother.id, { workstreamId: to.id });
      await sleep(200);
      await motherHolder.query("ROLLBACK");
      await sleep(200);
      await clientHolder.query("ROLLBACK");
      const [created, moved] = await Promise.all([creating, moving]);
      expect(created.parentId).toBe(mother.id);
      expect(moved.workstreamId).toBe(to.id);
    } finally {
      await releaseHolder(motherHolder);
      await releaseHolder(clientHolder);
    }
  });
});

describe("finding 6: creation always starts at not_started", () => {
  it("stores not_started even when the caller asks for done", async () => {
    const client = await newClient();
    const task = await createTask({ clientId: client.id, title: "Fora do fluxo?", status: "done" });
    expect(task.status).toBe("not_started");
    await expect(getTask(task.id)).resolves.toMatchObject({ status: "not_started" });
    expect((await listTaskEvents(task.id)).map((event) => event.kind)).toEqual(["created"]);
  });
});

describe("finding 9: status filter uses the displayed status", () => {
  it("finds an umbrella by its derived status, not its stored one", async () => {
    const client = await newClient();
    const umbrellaType = await newType({ isUmbrella: true });
    const plainType = await newType();
    const campaign = await createTask({ clientId: client.id, title: "Campanha", activityTypeId: umbrellaType.id });
    const delivery = await createTask({ parentId: campaign.id, title: "Entrega", activityTypeId: plainType.id });
    await updateTask(delivery.id, { status: "briefing" });
    await updateTask(delivery.id, { status: "todo" });
    await updateTask(delivery.id, { status: "in_progress" });
    await expect(getTask(campaign.id)).resolves.toMatchObject({ status: "not_started", derivedStatus: "in_progress" });

    const doing = await listWorkspaceTaskGroups({ clientId: client.id, status: "in_progress" });
    expect(doing.tasks.map((task) => task.id)).toContain(campaign.id);
    const notStarted = await listWorkspaceTaskGroups({ clientId: client.id, status: "not_started" });
    expect(notStarted.tasks.map((task) => task.id)).not.toContain(campaign.id);
  });
});

describe("finding 10: counts and alerts use the derived status on both levels", () => {
  it("counts a campaign open while a grandchild runs, even with a stored done above it", async () => {
    const client = await newClient();
    const umbrellaType = await newType({ isUmbrella: true });
    const plainType = await newType();
    const campaign = await createTask({ clientId: client.id, title: "Campanha", activityTypeId: umbrellaType.id });
    const delivery = await createTask({ parentId: campaign.id, title: "Entrega", activityTypeId: plainType.id });
    // A finished delivery retitled as an umbrella keeps its stored done...
    for (const status of ["briefing", "todo", "in_progress", "internal_review", "client_review", "awaiting_client", "done"] as const) {
      await updateTask(delivery.id, { status });
    }
    await updateTask(delivery.id, { activityTypeId: umbrellaType.id });
    // ...while its new step is still running.
    const step = await createTask({ parentId: delivery.id, title: "Etapa", activityTypeId: plainType.id });
    await updateTask(step.id, { status: "briefing" });
    await updateTask(step.id, { status: "todo" });
    await updateTask(step.id, { status: "in_progress" });

    await expect(getTask(campaign.id)).resolves.toMatchObject({ derivedStatus: "in_progress" });
    // Per-client counts are isolated from the other suites sharing this database.
    const counts = await listClients();
    expect(counts.find((entry) => entry.id === client.id)).toMatchObject({
      openTaskCount: 3,
      openRootTaskCount: 1,
    });

    // And the overdue campaign keeps its alert.
    await updateTask(campaign.id, { dueAt: "2027-06-01T12:00:00.000Z" });
    const alerted = await getCompanionSummary(new Date("2027-06-10T15:00:00.000Z"), 50);
    const own = alerted.warnings.filter((warning) => warning.clientName.startsWith(fx.run));
    expect(own.map((warning) => warning.id)).toContain(campaign.id);
  });
});

describe("finding 11: children keep their position order", () => {
  it("lists children by position even after one of them advances", async () => {
    const client = await newClient();
    const type = await newType();
    const mother = await createTask({ clientId: client.id, title: "Mãe" });
    const first = await createTask({ parentId: mother.id, title: "Passo A", activityTypeId: type.id });
    await createTask({ parentId: mother.id, title: "Passo B" });
    for (const status of ["briefing", "todo", "in_progress", "internal_review", "client_review", "awaiting_client", "done"] as const) {
      await updateTask(first.id, { status });
    }
    const reloaded = await getTask(mother.id);
    expect(reloaded.children.map((child) => child.title)).toEqual(["Passo A", "Passo B"]);
    // Advancing kept the position: the checklist order does not jump around.
    const [row] = await getDb().db.select({ position: tasks.position }).from(tasks).where(eq(tasks.id, first.id));
    expect(row.position).toBe(first.position);
  });
});

describe("finding 12: the list carries no events", () => {
  it("returns empty events on list and get; the activity loads paginated per task", async () => {
    const client = await newClient();
    const type = await newType();
    const task = await createTask({ clientId: client.id, title: "Com história", activityTypeId: type.id });
    await updateTask(task.id, { status: "briefing" });
    await updateTask(task.id, { status: "todo" });

    const groups = await listWorkspaceTaskGroups({ clientId: client.id });
    expect("events" in groups.tasks[0]!).toBe(false);
    await expect(getTask(task.id)).resolves.toMatchObject({ events: [] });

    const firstPage = await listTaskEvents(task.id, { limit: 2 });
    expect(firstPage.map((event) => event.kind)).toEqual(["status_changed", "status_changed"]);
    const secondPage = await listTaskEvents(task.id, { limit: 2, cursor: firstPage[firstPage.length - 1].id });
    expect(secondPage.map((event) => event.kind)).toEqual(["created"]);
  });
});

describe("finding 16: change and history commit together", () => {
  it("keeps neither the change nor the event when the event write fails after the update", async () => {
    const client = await newClient();
    const type = await newType();
    const task = await createTask({ clientId: client.id, title: "Atômica", activityTypeId: type.id });
    await updateTask(task.id, { status: "briefing" });
    await updateTask(task.id, { status: "todo" });

    // A ghost author: the task update lands first, then the event insert hits the foreign key.
    await expect(
      updateTask(task.id, { status: "in_progress" }, { type: "user", userId: randomUUID() }),
    ).rejects.toThrow();
    await expect(getTask(task.id)).resolves.toMatchObject({ status: "todo" });
    const rows = await getDb().db.select().from(taskEvents).where(eq(taskEvents.taskId, task.id));
    expect(rows.map((row) => row.kind).sort()).toEqual(["created", "status_changed", "status_changed"]);
  });
});

describe("suggestion 17: links are stored normalized", () => {
  it("stores the full address, not the text as typed", async () => {
    const client = await newClient();
    const task = await createTask({ clientId: client.id, title: "Com link", copyUrl: "https:docs.example.test/peca" });
    expect(task.copyUrl).toBe("https://docs.example.test/peca");
  });
});

describe("childless umbrella (product decision)", () => {
  it("shows not_started until the first child exists, whatever is stored", async () => {
    const client = await newClient();
    const umbrellaType = await newType({ isUmbrella: true });
    const plainType = await newType();
    const task = await createTask({ clientId: client.id, title: "Guarda-chuva", activityTypeId: plainType.id });
    await updateTask(task.id, { status: "briefing" });
    await updateTask(task.id, { status: "todo" });
    await updateTask(task.id, { activityTypeId: umbrellaType.id });
    await expect(getTask(task.id)).resolves.toMatchObject({ status: "todo", derivedStatus: "not_started" });
    const filtered = await listWorkspaceTaskGroups({ clientId: client.id, status: "not_started" });
    expect(filtered.tasks.map((entry) => entry.id)).toContain(task.id);
  });
});
