import { afterAll, afterEach, describe, expect, it } from "vitest";
import { closeSharedDb } from "@/db/client";
import {
  createActivityType,
  createClient,
  getTask,
  listTaskEvents,
  REVERT_WINDOW_MS,
  revertLastTransition,
  setTaskStatus,
  updateTask,
} from "@/data";
import { createFixtures, insertTaskRow } from "./fixtures";

const fx = createFixtures();

afterEach(async () => {
  await fx.cleanup();
});
afterAll(() => closeSharedDb());

async function newClient() {
  return createClient({ name: fx.name(), slug: fx.slug() });
}

function actorFor(userId: string) {
  return { type: "user" as const, userId };
}

async function advanceWith(userId: string, taskId: string, to: "in_progress" | "briefing" = "in_progress") {
  await setTaskStatus(taskId, to, actorFor(userId));
  const [last] = await listTaskEvents(taskId);
  if (!last || last.kind !== "status_changed") throw new Error("expected the advance event to be the last");
  return last;
}

describe("revertLastTransition", () => {
  it("returns the task to the previous status group at the exact position it had before the advance", async () => {
    const client = await newClient();
    const user = await fx.createUser();
    const first = await insertTaskRow({ clientId: client.id, title: "Primeira", status: "todo" });
    const middle = await insertTaskRow({ clientId: client.id, title: "Do meio", status: "todo" });
    const last = await insertTaskRow({ clientId: client.id, title: "Última", status: "todo" });
    const originalPosition = middle.position;

    const advance = await advanceWith(user.id, middle.id);
    expect((await getTask(middle.id)).status).toBe("in_progress");

    // Exactly 10 seconds after the advance is still inside the "no máximo 10 segundos" window.
    const reverted = await revertLastTransition(
      middle.id,
      user.id,
      new Date(advance.createdAt.getTime() + REVERT_WINDOW_MS),
    );

    expect(reverted.status).toBe("todo");
    expect(reverted.position).toBe(originalPosition);
    const restored = await getTask(middle.id);
    expect(restored.status).toBe("todo");
    expect(restored.position).toBe(originalPosition);
    expect(first.position).toBeLessThan(restored.position);
    expect(last.position).toBeGreaterThan(restored.position);
  });

  it("refuses after 10 seconds with a clear conflict and leaves the task advanced", async () => {
    const client = await newClient();
    const user = await fx.createUser();
    const task = await insertTaskRow({ clientId: client.id, title: "Fora do prazo", status: "todo" });
    const advance = await advanceWith(user.id, task.id);

    await expect(
      revertLastTransition(task.id, user.id, new Date(advance.createdAt.getTime() + REVERT_WINDOW_MS + 1)),
    ).rejects.toMatchObject({
      code: "conflict",
      message: "Passaram mais de 10 segundos desde o avanço: não é possível desfazer.",
    });

    expect((await getTask(task.id)).status).toBe("in_progress");
    const events = await listTaskEvents(task.id);
    expect(events.map((event) => event.kind)).toEqual(["status_changed", "created"]);
  });

  it("refuses when someone else tries to undo the advance", async () => {
    const client = await newClient();
    const author = await fx.createUser();
    const other = await fx.createUser();
    const task = await insertTaskRow({ clientId: client.id, title: "De outra pessoa", status: "todo" });
    const advance = await advanceWith(author.id, task.id);

    await expect(
      revertLastTransition(task.id, other.id, new Date(advance.createdAt.getTime() + 1000)),
    ).rejects.toMatchObject({
      code: "conflict",
      message: "Só quem avançou a tarefa pode desfazer.",
    });

    expect((await getTask(task.id)).status).toBe("in_progress");
    const events = await listTaskEvents(task.id);
    expect(events.map((event) => event.kind)).toEqual(["status_changed", "created"]);
  });

  it("shows the advance and the reversal in the task history", async () => {
    const client = await newClient();
    const user = await fx.createUser();
    const task = await insertTaskRow({ clientId: client.id, title: "Com histórico", status: "todo" });
    const advance = await advanceWith(user.id, task.id);

    await revertLastTransition(task.id, user.id, new Date(advance.createdAt.getTime() + 2000));

    const events = await listTaskEvents(task.id);
    expect(events.map((event) => event.kind)).toEqual(["status_reverted", "status_changed", "created"]);
    expect(events[0]).toMatchObject({
      actorType: "user",
      actorUserId: user.id,
      from: "in_progress",
      to: "todo",
    });
    expect(events[0].author?.email).toBe(user.email);
    expect(events[1]).toMatchObject({ from: "todo", to: "in_progress", actorUserId: user.id });
  });

  it("keeps the checklist position when a child task is reverted", async () => {
    const client = await newClient();
    const user = await fx.createUser();
    const mother = await insertTaskRow({ clientId: client.id, title: "Mãe", status: "todo" });
    const child = await insertTaskRow({
      clientId: client.id,
      parentId: mother.id,
      title: "Filha",
      status: "todo",
      position: 0,
    });
    const advance = await advanceWith(user.id, child.id);
    expect((await getTask(child.id)).position).toBe(0);

    const reverted = await revertLastTransition(
      child.id,
      user.id,
      new Date(advance.createdAt.getTime() + 1000),
    );
    expect(reverted.status).toBe("todo");
    expect(reverted.position).toBe(0);
  });

  it("refuses an umbrella task, which has no status of its own", async () => {
    const client = await newClient();
    const user = await fx.createUser();
    const type = await createActivityType({ name: fx.name("Guarda-chuva"), area: "creative", isUmbrella: true });
    const task = await insertTaskRow({
      clientId: client.id,
      title: "Guarda-chuva",
      activityTypeId: type.id,
    });

    await expect(revertLastTransition(task.id, user.id, new Date())).rejects.toMatchObject({
      code: "conflict",
      message: "Tarefa guarda-chuva não tem status próprio: não é possível desfazer.",
    });
    const events = await listTaskEvents(task.id);
    expect(events.map((event) => event.kind)).toEqual(["created"]);
  });

  it("refuses when another change happened after the advance", async () => {
    const client = await newClient();
    const user = await fx.createUser();
    const task = await insertTaskRow({ clientId: client.id, title: "Mudou depois", status: "todo" });
    const advance = await advanceWith(user.id, task.id);
    await updateTask(task.id, { title: "Renomeada" }, actorFor(user.id));

    await expect(
      revertLastTransition(task.id, user.id, new Date(advance.createdAt.getTime() + 1000)),
    ).rejects.toMatchObject({
      code: "conflict",
      message: "A última mudança da tarefa não foi um avanço de status.",
    });
    expect((await getTask(task.id)).status).toBe("in_progress");
  });
});
