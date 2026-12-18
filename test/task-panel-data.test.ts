import { afterAll, afterEach, describe, expect, it } from "vitest";
import { inArray, like } from "drizzle-orm";
import { getWorkspaceProps } from "@/app/workspace-props";
import { closeSharedDb, getDb } from "@/db/client";
import { agentAlerts, clients } from "@/db/schema";
import { createClient, getTaskByCode, listAgentAlerts } from "@/data";
import { createFixtures, insertTaskRow } from "./fixtures";

const fx = createFixtures();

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
});

describe("listAgentAlerts createdTaskCode", () => {
  it("leaves the linked task code empty while the alert has no task", async () => {
    const alerts = await listAgentAlerts({ state: "open" });
    for (const alert of alerts.filter((row) => row.createdTaskId === null)) {
      expect(alert.createdTaskCode).toBeNull();
    }
  });
});
