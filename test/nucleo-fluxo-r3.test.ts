// Round-3 reproductions of review-nucleo-fluxo-r2 (data layer): each test fails on the round-2 code
// and passes once the finding is fixed. Item 7 is the exception: both layers already agree, so the new
// test passes before and after; its teeth were proven by mutating each side once (see report).
import { and, eq, sql } from "drizzle-orm";
import type { PoolClient } from "pg";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { closeSharedDb, getDb } from "@/db/client";
import { activityTypes, taskEvents, tasks } from "@/db/schema";
import {
  childlessUmbrellaStatus,
  createActivityType,
  createClient,
  createTask,
  createWorkstream,
  getTask,
  isOpenStatus,
  listTaskEvents,
  taskOpenCondition,
  updateTask,
  type TaskStatus,
} from "@/data";
import { pgErrorCode } from "@/data/errors";
import { createFixtures, insertTaskRow } from "./fixtures";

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

/** Polls until `read` returns a value, or throws `message` after `timeoutMs`. */
async function waitFor<T>(read: () => Promise<T | undefined>, timeoutMs: number, message: string): Promise<T> {
  const started = Date.now();
  for (;;) {
    const value = await read();
    if (value !== undefined) return value;
    if (Date.now() - started > timeoutMs) throw new Error(message);
    await sleep(25);
  }
}

it("dates a status event after the event of the writer it waited for", async () => {
  const client = await newClient();
  const type = await newType();
  const task = await createTask({ clientId: client.id, title: "Campanha", activityTypeId: type.id });
  const { db, pool } = getDb();

  const { pending } = await db.transaction(async (holder) => {
    await holder.update(tasks).set({ status: "briefing" }).where(eq(tasks.id, task.id));
    const { rows: [writer] } = await holder.execute<{ pid: number }>(sql`select pg_backend_pid() as pid`);
    const pending = updateTask(task.id, { status: "todo" });
    // Only stamp the holder's event once the second transaction has actually hit the row lock.
    await waitFor(async () => {
      const result = await pool.query(
        "select 1 from pg_stat_activity where $1 = any(pg_blocking_pids(pid))",
        [writer.pid],
      );
      return result.rows[0];
    }, 3000, "second writer never waited for the task");
    await holder.insert(taskEvents).values({
      taskId: task.id,
      actorType: "user",
      kind: "status_changed",
      from: task.status,
      to: "briefing",
      createdAt: sql`statement_timestamp()`,
    });
    return { pending };
  });
  await pending;

  // Compare in Postgres to keep microsecond precision.
  const result = await db.execute(sql`
    select later.created_at > earlier.created_at as ordered
    from task_events earlier join task_events later on later.task_id = earlier.task_id
    where earlier.task_id = ${task.id} and earlier.kind = 'status_changed' and later.kind = 'status_changed'
      and earlier."to" = '"briefing"'::jsonb and later."to" = '"todo"'::jsonb
  `);
  expect(result.rows).toEqual([{ ordered: true }]);
});

describe("r3 item 1: activity pages over events with the same microsecond", () => {
  it("shows every event when one save writes a page-spanning group at once", async () => {
    const client = await newClient();
    const task = await createTask({ clientId: client.id, title: "Antes" });
    // One "Salvar" with seven changed fields: seven events in a single transaction.
    await updateTask(task.id, {
      title: "Depois",
      description: "Nova descrição",
      priority: "high",
      copyUrl: "https://exemplo.test/copy",
      kvUrl: "https://exemplo.test/kv",
      creativeUrl: "https://exemplo.test/criativo",
      landingPageUrl: "https://exemplo.test/lp",
    });
    // Pin the group to one microsecond timestamp, so the test does not depend on the clock.
    await getDb().db.execute(
      sql`update "task_events" set "created_at" = '2027-03-10 12:00:00.115234+00'
        where "task_id" = ${task.id} and "kind" = 'field_changed'`,
    );
    const all = await listTaskEvents(task.id);
    expect(all).toHaveLength(8);

    const first = await listTaskEvents(task.id, { limit: 5 });
    expect(first).toHaveLength(5);
    const second = await listTaskEvents(task.id, { cursor: first[first.length - 1]!.id, limit: 5 });
    expect(second).toHaveLength(3);
    const seen = new Set([...first, ...second].map((event) => event.id));
    expect(seen.size).toBe(8);
    expect(new Set(all.map((event) => event.id))).toEqual(seen);
  });
});

describe("r3 item 2: a new step lands after its siblings", () => {
  it("appends the new child at the end of the mother's children, whatever advanced", async () => {
    const client = await newClient();
    const mother = await createTask({ clientId: client.id, title: "Entrega" });
    const stepA = await createTask({ parentId: mother.id, title: "Passo A" });
    const stepB = await createTask({ parentId: mother.id, title: "Passo B" });
    await updateTask(stepA.id, { status: "briefing" });
    await updateTask(stepB.id, { status: "briefing" });
    // A long-lived board: the siblings sit above whatever the not_started group holds now.
    await getDb().db.update(tasks).set({ position: 1_000_000 }).where(eq(tasks.id, stepB.id));

    const stepC = await createTask({ parentId: mother.id, title: "Passo C" });
    expect(stepC.position).toBe(1_000_001);

    const full = await getTask(mother.id);
    expect(full.children.map((child) => child.title)).toEqual(["Passo A", "Passo B", "Passo C"]);
  });

  it("appends after migrated checklist items, done ones included", async () => {
    const client = await newClient();
    const mother = await createTask({ clientId: client.id, title: "Entrega migrada" });
    // Rows as the migration writes them: the old per-task checklist positions kept verbatim (here lifted
    // above the shared tables, as in the test above) and finished items kept as done.
    await insertTaskRow({
      clientId: client.id,
      parentId: mother.id,
      title: "Passo migrado 1",
      status: "done",
      position: 2_000_000,
    });
    await insertTaskRow({
      clientId: client.id,
      parentId: mother.id,
      title: "Passo migrado 2",
      status: "done",
      position: 2_000_001,
    });
    await insertTaskRow({
      clientId: client.id,
      parentId: mother.id,
      title: "Passo migrado 3",
      status: "done",
      position: 2_000_002,
    });

    const added = await createTask({ parentId: mother.id, title: "Passo novo" });
    expect(added.position).toBe(2_000_003);

    const full = await getTask(mother.id);
    expect(full.children.map((child) => child.title)).toEqual([
      "Passo migrado 1",
      "Passo migrado 2",
      "Passo migrado 3",
      "Passo novo",
    ]);
  });
});

describe("r3 item 6: creation racing two front moves", () => {
  // Long orchestration (three connections plus the deadlock detector's own second).
  it("retries instead of deadlocking when the mother changes clients mid-write", async () => {
    const a = await newClient();
    const b = await newClient();
    const from = await createWorkstream({ clientId: a.id, name: "Origem" });
    const to = await createWorkstream({ clientId: b.id, name: "Destino" });
    const mother = await createTask({ clientId: a.id, title: "Campanha", workstreamId: from.id });

    const pool = getDb().pool;
    // Park the creation on A's row, after it has read the mother's original placement.
    const blocker = await pool.connect();
    const probe = await pool.connect();
    await blocker.query("BEGIN");
    await blocker.query("SELECT id FROM clients WHERE id = $1 FOR UPDATE", [a.id]);

    // Every helper connection is checked out before the listener below: the pool emits "acquire"
    // on checkout, and this file runs alone in its worker, so the first checkout after that point
    // is the creation's own transaction, whose backend pid this test then watches.
    const holder = await pool.connect();
    const acquired: number[] = [];
    const onAcquire = (client: PoolClient) => {
      // pg sets the backend pid on the client at connect time; the types do not declare it.
      const pid = (client as unknown as { processID?: unknown }).processID;
      if (typeof pid === "number") acquired.push(pid);
    };
    pool.on("acquire", onAcquire);
    try {
      const deadlocks: string[] = [];
      const note = (label: string, error: unknown) => {
        if (pgErrorCode(error).code === "40P01") deadlocks.push(label);
      };
      const creation = createTask({ parentId: mother.id, title: "Etapa" });
      const settledCreation = creation.then(
        (task) => ({ ok: true as const, task }),
        (error: unknown) => ({ ok: false as const, error }),
      );

      const pid = await waitFor(async () => acquired[0], 10_000, "creation never took a connection");
      await waitFor(
        async () => {
          const result = await blocker.query("SELECT pg_backend_pid() = ANY(pg_blocking_pids($1)) AS blocked", [pid]);
          return result.rows[0].blocked || undefined;
        },
        10_000,
        "creation never parked on client A",
      );

      // Move the mother in the transaction holding A. NO KEY UPDATE lets the move keep its FK
      // reference to B but blocks the creation's FOR UPDATE when it discovers the new client.
      await blocker.query("UPDATE tasks SET client_id = $1, workstream_id = $2 WHERE id = $3", [b.id, to.id, mother.id]);
      await holder.query("BEGIN");
      await holder.query("SELECT id FROM clients WHERE id = $1 FOR NO KEY UPDATE", [b.id]);
      await blocker.query("COMMIT");

      // Someone holding the mother means the creation reached its row locks (old code parks there,
      // waiting for B). Fixed code instead rolls the first attempt back: its second attempt then waits
      // for B's row (a transactionid lock wait) without holding the mother.
      let motherHeld = false;
      let waitingWithoutMother = 0;
      const started = Date.now();
      while (Date.now() - started < 10_000) {
        try {
          await probe.query("SELECT id FROM tasks WHERE id = $1 FOR UPDATE NOWAIT", [mother.id]);
        } catch (error) {
          if ((error as { code?: string }).code === "55P03") {
            motherHeld = true;
            break;
          }
          throw error;
        }
        const waiting = await probe.query(
          "SELECT 1 FROM pg_locks WHERE not granted AND locktype = 'transactionid' AND pid = any($1::int[])",
          [[...acquired]],
        );
        waitingWithoutMother = waiting.rows.length > 0 ? waitingWithoutMother + 1 : 0;
        if (waitingWithoutMother >= 2) break;
        const settled = await Promise.race([
          settledCreation.then(() => true),
          sleep(25).then(() => false),
        ]);
        if (settled) break;
      }

      if (motherHeld) {
        // The second writer now wants the mother too: old code deadlocks (40P01 on one side),
        // fixed code rolls its first attempt back and this lock lands cleanly.
        const holderTookMother = holder
          .query("SELECT id FROM tasks WHERE id = $1 FOR UPDATE", [mother.id])
          .then(
            () => ({ ok: true as const }),
            (error: unknown) => ({ ok: false as const, error }),
          );
        const timeout = sleep(15_000).then(() => ({ ok: "timeout" as const }));
        const first = await Promise.race([settledCreation, holderTookMother, timeout]);
        if (first.ok === "timeout") throw new Error("neither side settled");
        // Release the holder before awaiting both sides: if it took the mother cleanly (fixed code,
        // first attempt already gone), the creation waits only for its B row and would never settle.
        // On old code the deadlock detector has already settled one side, so this changes nothing.
        await holder.query("ROLLBACK").catch(() => undefined);
        // Whatever settled first, let the other side land too, then release the holder.
        const [creationOutcome, holderOutcome] = await Promise.all([
          Promise.race([settledCreation, timeout]),
          Promise.race([holderTookMother, timeout]),
        ]);
        if (creationOutcome.ok === "timeout" || holderOutcome.ok === "timeout") {
          throw new Error("a side never settled");
        }
        if (!creationOutcome.ok) note("creation", creationOutcome.error);
        if (!holderOutcome.ok) note("holder", holderOutcome.error);
      }
      await holder.query("ROLLBACK").catch(() => undefined);

      // No deadlock on either side: the creation waited its turn and landed on B.
      expect(deadlocks).toEqual([]);
      const created = await creation;
      expect(created.parentId).toBe(mother.id);
      expect(created.clientId).toBe(b.id);
      expect(created.workstreamId).toBe(to.id);
    } finally {
      pool.off("acquire", onAcquire);
      await blocker.query("ROLLBACK").catch(() => undefined);
      blocker.release();
      await holder.query("ROLLBACK").catch(() => undefined);
      holder.release();
      probe.release();
    }
  }, 60_000);
});

describe("r3 item 7: childless umbrella counts as open in both layers", () => {
  it("keeps taskOpenCondition and childlessUmbrellaStatus in agreement", async () => {
    const displayed = childlessUmbrellaStatus();
    // Stored status contradicting the displayed one: whatever is stored, the SQL rule must follow
    // the display rule. Change either side and this test fails.
    const stored: TaskStatus = isOpenStatus(displayed) ? "done" : "not_started";
    const client = await newClient();
    const umbrella = await newType({ isUmbrella: true });
    const row = await insertTaskRow({
      clientId: client.id,
      title: "Guarda-chuva sem filhas",
      status: stored,
      activityTypeId: umbrella.id,
    });
    const { db } = getDb();
    const found = await db
      .select({ id: tasks.id })
      .from(tasks)
      .leftJoin(activityTypes, eq(tasks.activityTypeId, activityTypes.id))
      .where(and(eq(tasks.id, row.id), taskOpenCondition()));
    expect(found.length === 1).toBe(isOpenStatus(displayed));
  });
});
