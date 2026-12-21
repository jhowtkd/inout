import { afterAll, afterEach, describe, expect, it } from "vitest";
import { inArray, like } from "drizzle-orm";
import { getWorkspaceProps } from "@/app/workspace-props";
import { closeSharedDb, getDb } from "@/db/client";
import { agentAlerts, clients } from "@/db/schema";
import {
  createClient,
  createTask,
  getAgentAlertForTask,
  getTask,
  getTaskByCode,
  listAgentAlerts,
  listWorkspaceTaskGroups,
} from "@/data";
import { createFixtures, insertTaskRow } from "./fixtures";

const fx = createFixtures();

/** Inserts an acknowledged alert linked to the task, like createCorrectiveTask leaves it. */
async function linkAlert(clientId: string, task: { id: string }) {
  const [alert] = await getDb()
    .db.insert(agentAlerts)
    .values({
      agent: "meta_ads",
      clientId,
      adAccountId: null,
      kind: "overspend_month",
      severity: "critical",
      state: "acknowledged",
      title: "Gasto acima da verba",
      detail: "Detalhe da conta.",
      metrics: {},
      dataAsOf: "2026-12-09",
      dedupeKey: `${fx.run}:alert:${task.id}`,
      createdTaskId: task.id,
    })
    .returning();
  return alert;
}

async function cleanup() {
  const { db } = getDb();
  const ownClients = db.select({ id: clients.id }).from(clients).where(like(clients.slug, `${fx.run}-%`));
  await db.delete(agentAlerts).where(inArray(agentAlerts.clientId, ownClients));
  await fx.cleanup();
}

afterEach(cleanup);
afterAll(() => closeSharedDb());

describe("getTaskByCode", () => {
  it("returns the task with its client and details, accepting lowercase", async () => {
    const client = await createClient({ name: fx.name(), slug: fx.slug() });
    const row = await insertTaskRow({ clientId: client.id, title: "Tarefa por código" });

    const byCode = await getTaskByCode(row.code.toLowerCase());
    expect(byCode.id).toBe(row.id);
    expect(byCode.code).toBe(row.code);
    expect(byCode.client.id).toBe(client.id);
    expect(byCode.title).toBe("Tarefa por código");
  });

  it("refuses an invalid code as invalid input", async () => {
    for (const invalid of [null, "", "IN-", "AB-123", "IN-12x", 42]) {
      await expect(getTaskByCode(invalid)).rejects.toMatchObject({ code: "invalid_input" });
    }
  });

  it("resolves the top-level task a child or grandchild sits under, and null for the top-level task itself", async () => {
    const client = await createClient({ name: fx.name(), slug: fx.slug() });
    const root = await createTask({ clientId: client.id, title: "Principal da cadeia" });
    const child = await createTask({ parentId: root.id, title: "Filha da cadeia" });
    const grandchild = await createTask({ parentId: child.id, title: "Neta da cadeia" });

    const rootRef = { id: root.id, code: root.code, title: "Principal da cadeia" };
    expect((await getTaskByCode(root.code)).rootTask ?? null).toBeNull();
    expect((await getTaskByCode(child.code)).rootTask).toEqual(rootRef);
    expect((await getTaskByCode(grandchild.code)).rootTask).toEqual(rootRef);
    expect((await getTask(child.id)).rootTask).toEqual(rootRef);

    // The list projection carries the same reference on the nested rows.
    const groups = await listWorkspaceTaskGroups({ clientId: client.id });
    const listedRoot = groups.tasks.find((task) => task.id === root.id);
    expect(listedRoot?.rootTask ?? null).toBeNull();
    const listedChild = listedRoot?.children.find((task) => task.id === child.id);
    expect(listedChild?.rootTask).toEqual(rootRef);
    expect(listedChild?.children[0]?.rootTask).toEqual(rootRef);
  });

  it("reports a valid code without a task as not found", async () => {
    await expect(getTaskByCode("IN-999999999")).rejects.toMatchObject({
      code: "not_found",
      message: "Tarefa não encontrada.",
    });
  });
});

describe("getWorkspaceProps task panel", () => {
  it("loads the task for ?tarefa= and keeps the code in the filter", async () => {
    const client = await createClient({ name: fx.name(), slug: fx.slug() });
    const row = await insertTaskRow({ clientId: client.id, title: "Tarefa do painel" });

    const props = await getWorkspaceProps({ tarefa: row.code.toLowerCase() });
    expect(props.filter.taskCode).toBe(row.code);
    expect(props.taskPanel).toMatchObject({ code: row.code, task: { id: row.id, title: "Tarefa do painel" } });
  });

  it("keeps the panel data with a null task when the code does not exist", async () => {
    const props = await getWorkspaceProps({ tarefa: "IN-999999999" });
    expect(props.filter.taskCode).toBe("IN-999999999");
    expect(props.taskPanel).toEqual({ code: "IN-999999999", task: null });
  });

  it("ignores an invalid code and leaves the panel closed", async () => {
    const props = await getWorkspaceProps({ tarefa: "invalido" });
    expect(props.filter.taskCode).toBeNull();
    expect(props.taskPanel).toBeNull();
  });

  it("brings the linked alert along with an agent task for the panel badge", async () => {
    const client = await createClient({ name: fx.name(), slug: fx.slug() });
    const task = await createTask({ clientId: client.id, title: "Tarefa do aviso", source: "agent" });
    const alert = await linkAlert(client.id, task);
    const props = await getWorkspaceProps({ tarefa: task.code });
    expect(props.taskPanel?.task?.id).toBe(task.id);
    expect(props.taskPanel?.sourceAlert).toMatchObject({
      id: alert.id,
      state: "acknowledged",
      createdTaskCode: task.code,
      clientName: client.name,
      clientSlug: client.slug,
    });
  });

  it("leaves the linked alert out for a task that did not come from an alert", async () => {
    const client = await createClient({ name: fx.name(), slug: fx.slug() });
    const row = await insertTaskRow({ clientId: client.id, title: "Tarefa comum" });
    const props = await getWorkspaceProps({ tarefa: row.code });
    expect(props.taskPanel?.task?.id).toBe(row.id);
    expect(props.taskPanel?.sourceAlert).toBeUndefined();
  });
});

describe("getAgentAlertForTask", () => {
  it("finds the alert that created a task and returns its list shape", async () => {
    const client = await createClient({ name: fx.name(), slug: fx.slug() });
    const task = await createTask({ clientId: client.id, title: "Corrigir aviso", source: "agent" });
    const alert = await linkAlert(client.id, task);
    expect(await getAgentAlertForTask(task.id)).toMatchObject({
      id: alert.id,
      state: "acknowledged",
      clientName: client.name,
      clientSlug: client.slug,
      accountName: null,
      createdTaskCode: task.code,
    });
  });

  it("returns null when the task has no linked alert and refuses an invalid id", async () => {
    const client = await createClient({ name: fx.name(), slug: fx.slug() });
    const row = await insertTaskRow({ clientId: client.id, title: "Sem aviso" });
    expect(await getAgentAlertForTask(row.id)).toBeNull();
    for (const invalid of [null, "", "nao-e-uuid", 42]) {
      await expect(getAgentAlertForTask(invalid)).rejects.toMatchObject({ code: "invalid_input" });
    }
  });
});

describe("listAgentAlerts createdTaskCode", () => {
  it("leaves the linked task code empty while the alert has no task", async () => {
    const alerts = await listAgentAlerts({ state: "open" });
    for (const alert of alerts.filter((row) => row.createdTaskId === null)) {
      expect(alert.createdTaskCode).toBeNull();
    }
  });
});
