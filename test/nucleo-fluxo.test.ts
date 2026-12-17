import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { closeSharedDb, getDb } from "@/db/client";
import { taskEvents } from "@/db/schema";
import {
  createActivityType,
  createClient,
  createTask,
  createWorkstream,
  getTask,
  listTaskEvents,
  updateTask,
} from "@/data";
import { createFixtures, insertTaskRow } from "./fixtures";

const fx = createFixtures();

afterEach(() => fx.cleanup());
afterAll(() => closeSharedDb());

function newClient() {
  return createClient({ name: fx.name(), slug: fx.slug() });
}

function newType(override: Record<string, unknown> = {}) {
  return createActivityType({ name: fx.name("Tipo"), area: "creative", ...override });
}

async function eventKinds(taskId: string) {
  const rows = await getDb().db.select().from(taskEvents).where(eq(taskEvents.taskId, taskId));
  return rows.map((row) => row.kind).sort();
}

describe("internal review waiver", () => {
  async function taskInExecution(skipsInternalReview: boolean) {
    const client = await newClient();
    const type = await newType({ skipsInternalReview });
    const task = await insertTaskRow({ clientId: client.id, title: "Execução", activityTypeId: type.id, status: "todo" });
    await updateTask(task.id, { status: "in_progress" });
    return task;
  }

  it("jumps from execution to client review when the type waives the internal review", async () => {
    const task = await taskInExecution(true);
    await expect(updateTask(task.id, { status: "client_review" })).resolves.toMatchObject({
      status: "client_review",
    });
  });

  it("still allows the internal review when the type waives it", async () => {
    const task = await taskInExecution(true);
    await expect(updateTask(task.id, { status: "internal_review" })).resolves.toMatchObject({
      status: "internal_review",
    });
  });

  it("refuses the jump when the type does not waive it", async () => {
    const task = await taskInExecution(false);
    await expect(updateTask(task.id, { status: "client_review" })).rejects.toMatchObject({
      code: "invalid_input",
      fieldErrors: { status: "Não é possível mover de Fazendo para Aprovação cliente. O próximo passo permitido é Aprovação interna." },
    });
    await expect(getTask(task.id)).resolves.toMatchObject({ status: "in_progress" });
  });
});

describe("briefing gate", () => {
  it("refuses briefing to todo without an activity type", async () => {
    const client = await newClient();
    const task = await insertTaskRow({ clientId: client.id, title: "Sem tipo", status: "briefing" });
    await expect(updateTask(task.id, { status: "todo" })).rejects.toMatchObject({
      code: "invalid_input",
      fieldErrors: { activityTypeId: "Escolha o tipo de atividade antes de mover para A fazer." },
    });
  });

  it("passes briefing to todo once the type is chosen, even in the same update", async () => {
    const client = await newClient();
    const type = await newType();
    const task = await insertTaskRow({ clientId: client.id, title: "Sem tipo", status: "briefing" });
    await expect(updateTask(task.id, { activityTypeId: type.id, status: "todo" })).resolves.toMatchObject({
      status: "todo",
      activityTypeId: type.id,
    });
  });
});

describe("front inheritance", () => {
  it("inherits the client from the front on creation", async () => {
    const client = await newClient();
    const front = await createWorkstream({ clientId: client.id, name: "Varejo" });
    const task = await createTask({ clientId: client.id, title: "Na frente", workstreamId: front.id });
    expect(task).toMatchObject({ clientId: client.id, workstreamId: front.id });
  });

  it("refuses a front of another client", async () => {
    const a = await newClient();
    const b = await newClient();
    const front = await createWorkstream({ clientId: b.id, name: "Varejo" });
    await expect(createTask({ clientId: a.id, title: "Tarefa", workstreamId: front.id })).rejects.toMatchObject({
      code: "invalid_input",
      fieldErrors: { workstreamId: "A frente pertence a outro cliente." },
    });
  });

  it("moves the client with the front, in the same transaction, children included", async () => {
    const a = await newClient();
    const b = await newClient();
    const from = await createWorkstream({ clientId: a.id, name: "Origem" });
    const to = await createWorkstream({ clientId: b.id, name: "Destino" });
    const task = await createTask({ clientId: a.id, title: "Mãe", workstreamId: from.id });
    const child = await createTask({ parentId: task.id, title: "Filha" });
    const grandchild = await createTask({ parentId: child.id, title: "Neta" });

    await expect(updateTask(task.id, { workstreamId: to.id })).resolves.toMatchObject({
      clientId: b.id,
      workstreamId: to.id,
    });
    await expect(getTask(child.id)).resolves.toMatchObject({ clientId: b.id, workstreamId: to.id });
    await expect(getTask(grandchild.id)).resolves.toMatchObject({ clientId: b.id, workstreamId: to.id });
    // Every follower carries its own moved event
    for (const id of [task.id, child.id, grandchild.id]) {
      expect(await eventKinds(id)).toContain("moved");
    }
  });

  it("refuses a direct client change that strands the front", async () => {
    const a = await newClient();
    const b = await newClient();
    const front = await createWorkstream({ clientId: a.id, name: "Varejo" });
    const task = await createTask({ clientId: a.id, title: "Na frente", workstreamId: front.id });
    await expect(updateTask(task.id, { clientId: b.id })).rejects.toMatchObject({
      code: "invalid_input",
      fieldErrors: { clientId: "A frente pertence a outro cliente." },
    });
  });

  it("clears the front without touching the client", async () => {
    const client = await newClient();
    const front = await createWorkstream({ clientId: client.id, name: "Varejo" });
    const task = await createTask({ clientId: client.id, title: "Na frente", workstreamId: front.id });
    await expect(updateTask(task.id, { workstreamId: null })).resolves.toMatchObject({
      clientId: client.id,
      workstreamId: null,
    });
  });
});

describe("children", () => {
  it("inherits the client and the front of the mother", async () => {
    const client = await newClient();
    const front = await createWorkstream({ clientId: client.id, name: "Varejo" });
    const mother = await createTask({ clientId: client.id, title: "Mãe", workstreamId: front.id });
    const child = await createTask({ parentId: mother.id, title: "Filha" });
    expect(child).toMatchObject({ clientId: client.id, workstreamId: front.id, parentId: mother.id });
  });

  it("refuses a child of another client or front", async () => {
    const a = await newClient();
    const b = await newClient();
    const frontB = await createWorkstream({ clientId: b.id, name: "Varejo" });
    const mother = await createTask({ clientId: a.id, title: "Mãe" });
    await expect(createTask({ parentId: mother.id, clientId: b.id, title: "Filha" })).rejects.toMatchObject({
      code: "invalid_input",
      fieldErrors: { clientId: "A filha herda o cliente da mãe." },
    });
    await expect(
      createTask({ parentId: mother.id, title: "Filha", workstreamId: frontB.id }),
    ).rejects.toMatchObject({
      code: "invalid_input",
      fieldErrors: { workstreamId: "A filha herda a frente da mãe." },
    });
  });

  it("refuses a mother that does not exist", async () => {
    await expect(createTask({ parentId: randomUUID(), title: "Órfã" })).rejects.toMatchObject({ code: "not_found" });
  });

  it("refuses a third level below the top task", async () => {
    const client = await newClient();
    const top = await createTask({ clientId: client.id, title: "Mãe" });
    const child = await createTask({ parentId: top.id, title: "Filha" });
    const grandchild = await createTask({ parentId: child.id, title: "Neta" });
    await expect(createTask({ parentId: grandchild.id, title: "Bisneta" })).rejects.toMatchObject({
      code: "invalid_input",
      fieldErrors: { parentId: "No máximo dois níveis abaixo da tarefa principal." },
    });
  });

  it("refuses cycles and self-mothering", async () => {
    const client = await newClient();
    const top = await createTask({ clientId: client.id, title: "Mãe" });
    const child = await createTask({ parentId: top.id, title: "Filha" });
    await expect(updateTask(top.id, { parentId: top.id })).rejects.toMatchObject({
      code: "invalid_input",
      fieldErrors: { parentId: expect.any(String) },
    });
    await expect(updateTask(top.id, { parentId: child.id })).rejects.toMatchObject({
      code: "invalid_input",
      fieldErrors: { parentId: "Não é possível mover: criaria um ciclo." },
    });
  });

  it("refuses a reparenting that would push a descendant to the third level", async () => {
    const client = await newClient();
    const top = await createTask({ clientId: client.id, title: "Mãe" });
    const child = await createTask({ parentId: top.id, title: "Filha" });
    await createTask({ parentId: child.id, title: "Neta" });
    const other = await createTask({ clientId: client.id, title: "Outra" });
    const otherChild = await createTask({ parentId: other.id, title: "Outra filha" });
    // child (with its own child) under otherChild would sit at level 2 with a level-3 descendant
    await expect(updateTask(child.id, { parentId: otherChild.id })).rejects.toMatchObject({
      code: "invalid_input",
      fieldErrors: { parentId: "No máximo dois níveis abaixo da tarefa principal." },
    });
  });

  it("reparents a subtree, which inherits the new mother", async () => {
    const a = await newClient();
    const b = await newClient();
    const motherA = await createTask({ clientId: a.id, title: "Mãe A" });
    const child = await createTask({ parentId: motherA.id, title: "Filha" });
    const motherB = await createTask({ clientId: b.id, title: "Mãe B" });

    await expect(updateTask(child.id, { parentId: motherB.id })).resolves.toMatchObject({
      parentId: motherB.id,
      clientId: b.id,
    });
  });

  it("detaches a child, which keeps its client and front", async () => {
    const client = await newClient();
    const front = await createWorkstream({ clientId: client.id, name: "Varejo" });
    const mother = await createTask({ clientId: client.id, title: "Mãe", workstreamId: front.id });
    const child = await createTask({ parentId: mother.id, title: "Filha" });
    await expect(updateTask(child.id, { parentId: null })).resolves.toMatchObject({
      parentId: null,
      clientId: client.id,
      workstreamId: front.id,
    });
  });
});

describe("umbrella tasks", () => {
  it("refuses a direct status change", async () => {
    const client = await newClient();
    const umbrellaType = await newType({ isUmbrella: true });
    const task = await createTask({ clientId: client.id, title: "Guarda-chuva", activityTypeId: umbrellaType.id });
    await expect(updateTask(task.id, { status: "briefing" })).rejects.toMatchObject({
      code: "invalid_input",
      fieldErrors: { status: "Tarefa guarda-chuva não tem status próprio: ele é calculado das filhas." },
    });
  });

  it("derives done when every child is done, else the least advanced child", async () => {
    const client = await newClient();
    const umbrellaType = await newType({ isUmbrella: true });
    const task = await createTask({ clientId: client.id, title: "Guarda-chuva", activityTypeId: umbrellaType.id });
    // Childless: not_started shows until the first child exists
    await expect(getTask(task.id)).resolves.toMatchObject({ derivedStatus: "not_started" });

    const first = await insertTaskRow({ clientId: client.id, parentId: task.id, title: "Filha 1", status: "done" });
    await insertTaskRow({ clientId: client.id, parentId: task.id, title: "Filha 2", status: "todo" });
    await expect(getTask(task.id)).resolves.toMatchObject({ derivedStatus: "todo" });

    expect(first.status).toBe("done");
    const second = (await getTask(task.id)).children.find((child) => child.status === "todo")!;
    // Walk the second child to done through the pipeline
    const type = await newType();
    await updateTask(second.id, { activityTypeId: type.id });
    for (const status of ["in_progress", "internal_review", "client_review", "awaiting_client", "done"] as const) {
      await updateTask(second.id, { status });
    }
    const derived = await getTask(task.id);
    expect(derived.derivedStatus).toBe("done");
    expect(derived.status).toBe("not_started");
  });

  it("derives through nested umbrellas", async () => {
    const client = await newClient();
    const umbrellaType = await newType({ isUmbrella: true });
    const top = await createTask({ clientId: client.id, title: "Topo", activityTypeId: umbrellaType.id });
    const middle = await createTask({ parentId: top.id, title: "Meio", activityTypeId: umbrellaType.id });
    await insertTaskRow({ clientId: client.id, parentId: middle.id, title: "Etapa", status: "in_progress" });
    await expect(getTask(top.id)).resolves.toMatchObject({ derivedStatus: "in_progress" });
    await expect(getTask(middle.id)).resolves.toMatchObject({ derivedStatus: "in_progress" });
  });
});

describe("task events", () => {
  it("records status changes with from and to, newest first", async () => {
    const client = await newClient();
    const type = await newType();
    const task = await createTask({ clientId: client.id, title: "Com história", activityTypeId: type.id });
    await updateTask(task.id, { status: "briefing" });
    await updateTask(task.id, { status: "todo" });

    const events = await listTaskEvents(task.id);
    expect(events.map((event) => event.kind)).toEqual(["status_changed", "status_changed", "created"]);
    expect(events[0]).toMatchObject({ from: "briefing", to: "todo" });
    expect(events[1]).toMatchObject({ from: "not_started", to: "briefing" });
  });

  it("records assignee, due, move and field changes", async () => {
    const a = await newClient();
    const b = await newClient();
    const user = await fx.createUser();
    const task = await createTask({ clientId: a.id, title: "Original" });

    await updateTask(task.id, { assigneeId: user.id });
    await updateTask(task.id, { dueAt: "2027-01-15T12:00:00.000Z" });
    await updateTask(task.id, { clientId: b.id });
    await updateTask(task.id, { title: "Renomeada", description: "Nova", priority: "high" });

    const events = await listTaskEvents(task.id);
    const byKind = new Map(events.map((event) => [event.kind, event] as const));
    expect(byKind.get("assignee_changed")).toMatchObject({ from: null, to: user.id });
    expect(byKind.get("due_changed")).toMatchObject({ from: null, to: "2027-01-15T12:00:00.000Z" });
    expect(byKind.get("moved")).toMatchObject({
      from: { clientId: a.id, workstreamId: null, parentId: null },
      to: { clientId: b.id, workstreamId: null, parentId: null },
    });
    const fields = events.filter((event) => event.kind === "field_changed").map((event) => event.to);
    // Field names only: never the title or description contents
    expect(fields).toContainEqual({ field: "title" });
    expect(fields).toContainEqual({ field: "description" });
    expect(fields).toContainEqual({ field: "priority" });
    expect(JSON.stringify(events)).not.toContain("Renomeada");
  });

  it("resolves the user author of each event", async () => {
    const client = await newClient();
    const user = await fx.createUser();
    const task = await createTask({ clientId: client.id, title: "Autoria" }, { type: "user", userId: user.id });
    const [event] = await listTaskEvents(task.id);
    expect(event).toMatchObject({ kind: "created", actorType: "user", actorUserId: user.id });
    expect(event.author).toEqual({ name: user.name, email: user.email });
  });

  it("leaves no event without a change and no change without an event", async () => {
    const client = await newClient();
    const type = await newType();
    const task = await insertTaskRow({ clientId: client.id, title: "Atômica", activityTypeId: type.id, status: "todo" });

    // A refused move writes nothing: neither a status change nor an event
    await expect(updateTask(task.id, { status: "done" })).rejects.toMatchObject({ code: "invalid_input" });
    expect(await eventKinds(task.id)).toEqual(["created"]);
    await expect(getTask(task.id)).resolves.toMatchObject({ status: "todo" });

    // A change that fails halfway (valid status, invalid sibling field) also writes nothing
    await expect(updateTask(task.id, { status: "in_progress", dueAt: "amanhã" })).rejects.toMatchObject({
      code: "invalid_input",
    });
    expect(await eventKinds(task.id)).toEqual(["created"]);
    await expect(getTask(task.id)).resolves.toMatchObject({ status: "todo", dueAt: null });

    // And every committed change carries its events
    await updateTask(task.id, { status: "in_progress" });
    expect(await eventKinds(task.id)).toEqual(["created", "status_changed"]);
  });
});
