import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { eq, inArray, like } from "drizzle-orm";
import { refresh } from "next/cache";
import * as actions from "@/app/actions";
import type { ActionResult } from "@/app/action-result";
import { UNAUTHENTICATED_MESSAGE, findSessionByToken } from "@/auth/session";
import { closeSharedDb, getDb } from "@/db/client";
import { activityTypes, clients, sessions, tasks, users, workstreams } from "@/db/schema";
import { createClient } from "@/data";
import { createFixtures, insertTaskRow, stubTestAuthEnv } from "./fixtures";

vi.mock("next/cache", () => ({ refresh: vi.fn() }));

// Same session cookie jar as the other action tests: the token each scenario chooses
const cookieJar = vi.hoisted(() => ({ sessionToken: undefined as string | undefined }));
vi.mock("next/headers", () => ({
  cookies: async () => {
    const { getAuthConfig } = await import("@/auth/config");
    const sessionCookieName = getAuthConfig()?.sessionCookieName;
    return {
      get: (name: string) =>
        name === sessionCookieName && cookieJar.sessionToken
          ? { name, value: cookieJar.sessionToken }
          : undefined,
      set: () => undefined,
      delete: () => undefined,
    };
  },
}));

const fx = createFixtures();

beforeEach(() => {
  stubTestAuthEnv();
  vi.mocked(refresh).mockClear();
});
afterEach(async () => {
  await fx.cleanup();
  cookieJar.sessionToken = undefined;
  vi.unstubAllEnvs();
});
afterAll(() => closeSharedDb());

type AnyAction = (first?: unknown, second?: unknown) => Promise<ActionResult<unknown>>;

function exportedActions(): Array<[string, AnyAction]> {
  return Object.entries(actions)
    .filter((entry) => typeof entry[1] === "function")
    .map(([name, action]) => [name, action as AnyAction]);
}

// Scoped to this run's prefix: test files run in parallel against the same database, so global counts race
async function tableCounts() {
  const { db } = getDb();
  const clientRows = await db.select({ id: clients.id }).from(clients).where(like(clients.slug, `${fx.run}-%`));
  const userRows = await db.select({ id: users.id }).from(users).where(like(users.email, `${fx.run}-%`));
  const clientIds = clientRows.map((row) => row.id);
  const userIds = userRows.map((row) => row.id);
  const taskRows =
    clientIds.length === 0
      ? []
      : await db.select({ id: tasks.id }).from(tasks).where(inArray(tasks.clientId, clientIds));
  const workstreamRows =
    clientIds.length === 0
      ? []
      : await db.select({ id: workstreams.id }).from(workstreams).where(inArray(workstreams.clientId, clientIds));
  const typeRows = await db.select({ id: activityTypes.id }).from(activityTypes).where(like(activityTypes.name, `${fx.run}%`));
  const sessionRows =
    userIds.length === 0
      ? []
      : await db.select({ id: sessions.id }).from(sessions).where(inArray(sessions.userId, userIds));
  return {
    clients: clientRows.length,
    tasks: taskRows.length,
    workstreams: workstreamRows.length,
    activityTypes: typeRows.length,
    users: userRows.length,
    sessions: sessionRows.length,
  };
}

describe("server actions without a session", () => {
  it("knows every action it is about to cover", () => {
    const names = exportedActions().map(([name]) => name);
    expect(names.length).toBeGreaterThan(0);
    for (const expected of [
      "createClientAction",
      "registerClientChaseAction",
      "undoClientChaseAction",
      "updateClientAction",
      "setClientArchivedAction",
      "deleteClientAction",
      "createTaskAction",
      "updateTaskAction",
      "setTaskStatusAction",
      "revertTaskStatusAction",
      "listTaskGroupAction",
      "listTaskGroupLinesAction",
      "listOverdueTasksAction",
      "searchTasksAction",
      "deleteTaskAction",
      "createActivityTypeAction",
      "updateActivityTypeAction",
      "reorderActivityTypesAction",
      "createWorkstreamAction",
      "updateWorkstreamAction",
      "requestAgentRunAction",
      "getAgentRunRequestAction",
      "logoutAction",
    ]) {
      expect(names).toContain(expected);
    }
  });

  it("rejects every exported action without writing anything", async () => {
    const before = await tableCounts();
    for (const [name, action] of exportedActions()) {
      // Invalid arguments on purpose: the session check runs before any validation or data access, so an
      // action that forgot it answers with a validation error (or writes) instead of unauthenticated
      const result = await action(undefined, undefined);
      expect(result, name).toEqual({ ok: false, error: UNAUTHENTICATED_MESSAGE, fieldErrors: {} });
    }
    expect(await tableCounts()).toEqual(before);
    expect(refresh).not.toHaveBeenCalled();
  });

  it("rejects every exported action with a tampered token too", async () => {
    const user = await fx.createUser();
    const token = await fx.createSession(user.id);
    cookieJar.sessionToken = `${token.slice(0, -2)}${token.endsWith("AA") ? "BB" : "AA"}`;
    const before = await tableCounts();
    for (const [name, action] of exportedActions()) {
      const result = await action(undefined, undefined);
      expect(result, name).toEqual({ ok: false, error: UNAUTHENTICATED_MESSAGE, fieldErrors: {} });
    }
    expect(await tableCounts()).toEqual(before);
  });

  it("rejects every exported action when sign-in is not configured, even with a valid token", async () => {
    const user = await fx.createUser();
    cookieJar.sessionToken = await fx.createSession(user.id);
    // Blanked explicitly so a developer .env with real configuration cannot mask the fail-closed behavior
    vi.unstubAllEnvs();
    for (const name of ["APP_URL", "GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "GOOGLE_ALLOWED_DOMAIN"]) {
      vi.stubEnv(name, "");
    }
    const before = await tableCounts();
    for (const [name, action] of exportedActions()) {
      const result = await action(undefined, undefined);
      expect(result, name).toEqual({ ok: false, error: UNAUTHENTICATED_MESSAGE, fieldErrors: {} });
    }
    expect(await tableCounts()).toEqual(before);
  });
});

describe("server actions with a session", () => {
  it("signs out by deleting the session", async () => {
    const user = await fx.createUser();
    const token = await fx.createSession(user.id);
    cookieJar.sessionToken = token;
    await expect(actions.logoutAction()).resolves.toEqual({ ok: true, data: null });
    expect(await findSessionByToken(token)).toBeNull();
  });

  it("creates tasks assigned to the authenticated user, ignoring a forged assignee", async () => {
    const author = await fx.createUser();
    const other = await fx.createUser();
    cookieJar.sessionToken = await fx.createSession(author.id);
    const client = await createClient({ name: fx.name(), slug: fx.slug() });

    const created = await actions.createTaskAction({ clientId: client.id, title: "Tarefa autenticada" });
    if (!created.ok) throw new Error(`expected ok, got ${JSON.stringify(created)}`);
    expect(created.data.assigneeId).toBe(author.id);

    const forged = await actions.createTaskAction({ clientId: client.id, title: "Forjada", assigneeId: other.id });
    if (!forged.ok) throw new Error(`expected ok, got ${JSON.stringify(forged)}`);
    expect(forged.data.assigneeId).toBe(author.id);
  });

  it("reverts only the signed-in user's own last advance", async () => {
    const author = await fx.createUser();
    const other = await fx.createUser();
    cookieJar.sessionToken = await fx.createSession(author.id);
    const client = await createClient({ name: fx.name(), slug: fx.slug() });
    const task = await insertTaskRow({ clientId: client.id, title: "Tarefa para desfazer", status: "todo" });

    await expect(actions.setTaskStatusAction(task.id, "in_progress", "todo")).resolves.toMatchObject({ ok: true });
    vi.mocked(refresh).mockClear();
    const reverted = await actions.revertTaskStatusAction(task.id);
    if (!reverted.ok) throw new Error(`expected ok, got ${JSON.stringify(reverted)}`);
    expect(reverted.data.status).toBe("todo");
    expect(refresh).toHaveBeenCalled();

    await expect(actions.setTaskStatusAction(task.id, "in_progress", "todo")).resolves.toMatchObject({ ok: true });
    cookieJar.sessionToken = await fx.createSession(other.id);
    await expect(actions.revertTaskStatusAction(task.id)).resolves.toMatchObject({
      ok: false,
      error: "Só quem avançou a tarefa pode desfazer.",
    });
  });

  it("refuses an advance from a screen that is behind and sends the current page along", async () => {
    const user = await fx.createUser();
    cookieJar.sessionToken = await fx.createSession(user.id);
    const client = await createClient({ name: fx.name(), slug: fx.slug() });
    const task = await insertTaskRow({ clientId: client.id, title: "Aba antiga", status: "todo" });
    vi.mocked(refresh).mockClear();

    const stale = { ok: false, error: "Esta tarefa já mudou de etapa. Confira a etapa atual antes de avançar.", fieldErrors: {} };
    await expect(actions.setTaskStatusAction(task.id, "briefing", "not_started")).resolves.toEqual(stale);
    expect(refresh).toHaveBeenCalledTimes(1);
    // The type chosen next to the button is written first, under the same condition
    await expect(actions.updateTaskAction(task.id, { activityTypeId: null }, "briefing")).resolves.toEqual(stale);
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it("searches tasks read-only, including child tasks, without refreshing the page", async () => {
    const user = await fx.createUser();
    cookieJar.sessionToken = await fx.createSession(user.id);
    const client = await createClient({ name: fx.name(), slug: fx.slug() });
    const parent = await insertTaskRow({ clientId: client.id, title: `Pai ${fx.run}` });
    const child = await insertTaskRow({
      clientId: client.id,
      parentId: parent.id,
      title: `Relatório filho ${fx.run}`,
    });

    const result = await actions.searchTasksAction(`relatorio filho ${fx.run}`);
    if (!result.ok) throw new Error(`expected ok, got ${JSON.stringify(result)}`);
    expect(result.data.map((task) => task.code)).toEqual([child.code]);
    expect(refresh).not.toHaveBeenCalled();

    await expect(actions.searchTasksAction(42 as unknown as string)).resolves.toMatchObject({
      ok: false,
      fieldErrors: { query: expect.any(String) },
    });
    expect(refresh).not.toHaveBeenCalled();
  });

  it("pages a status group read-only without refreshing the page", async () => {
    const user = await fx.createUser();
    cookieJar.sessionToken = await fx.createSession(user.id);
    const client = await createClient({ name: fx.name(), slug: fx.slug() });
    const done = await insertTaskRow({ clientId: client.id, title: "Concluída da etapa", status: "done" });

    const result = await actions.listTaskGroupAction({
      clientId: client.id,
      status: "done",
      limit: 5,
      offset: 0,
    });
    if (!result.ok) throw new Error(`expected ok, got ${JSON.stringify(result)}`);
    expect(result.data.tasks.map((task) => task.id)).toEqual([done.id]);
    expect(refresh).not.toHaveBeenCalled();

    await expect(
      actions.listTaskGroupAction({ status: "invalid" } as unknown as Parameters<typeof actions.listTaskGroupAction>[0]),
    ).resolves.toMatchObject({ ok: false, fieldErrors: { status: expect.any(String) } });
    expect(refresh).not.toHaveBeenCalled();
  });

  it("lists a group of Tarefas for the person of the session, read-only, whatever the input says", async () => {
    const [user, other] = [await fx.createUser(), await fx.createUser()];
    cookieJar.sessionToken = await fx.createSession(user.id);
    const client = await createClient({ name: fx.name(), slug: fx.slug() });
    for (const [title, assigneeId] of [["Minha", user.id], ["De outra pessoa", other.id]] as const) {
      const row = await insertTaskRow({ clientId: client.id, title });
      await getDb().db.update(tasks).set({ assigneeId }).where(eq(tasks.id, row.id));
    }

    const result = await actions.listTaskGroupLinesAction({ clientId: client.id, group: "undated" });
    expect(result).toMatchObject({ ok: true, data: { group: "undated", counts: { undated: 1 }, lines: [{ title: "Minha" }] } });

    const forged = { group: "undated", isAdmin: true } as Parameters<typeof actions.listTaskGroupLinesAction>[0];
    await expect(actions.listTaskGroupLinesAction(forged)).resolves.toMatchObject({
      ok: false,
      fieldErrors: { isAdmin: expect.any(String) },
    });
    await getDb().db.update(tasks).set({ dueAt: new Date("2020-01-01") }).where(eq(tasks.clientId, client.id));
    const overdue = await actions.listOverdueTasksAction({ slice: "todas", clientId: client.id });
    expect(overdue).toMatchObject({ ok: true, data: { total: 1, lines: [{ title: "Minha" }] } });
    const forgedOverdue = { slice: "todas" as const, isAdmin: true };
    await expect(actions.listOverdueTasksAction(forgedOverdue)).resolves.toMatchObject({
      ok: false,
      fieldErrors: { isAdmin: expect.any(String) },
    });
    expect(refresh).not.toHaveBeenCalled();
  });
});

it.each(["admin", "member"] as const)("records only the displayed tasks and checks visibility again on undo (%s)", async (role) => {
  const user = await fx.createUser();
  const { db } = getDb();
  await db.update(users).set({ role }).where(eq(users.id, user.id));
  cookieJar.sessionToken = await fx.createSession(user.id);
  const client = await createClient({ name: fx.name(), slug: fx.slug() });
  const row = await insertTaskRow({ clientId: client.id, title: "Cartaz", status: "awaiting_client", dueAt: "2020-01-01T15:00:00Z" });
  const register = () => actions.registerClientChaseAction([row.id], "email", [row.id]);
  if (role === "member") expect(await register()).toMatchObject({ ok: false });
  await db.update(tasks).set({ assigneeId: user.id }).where(eq(tasks.id, row.id));
  expect(await actions.registerClientChaseAction([row.id], "sms", [row.id])).toMatchObject({ ok: false });
  expect(await actions.registerClientChaseAction([row.id], "email", [client.id])).toMatchObject({ ok: false, error: expect.stringContaining("assuntos mudaram") });
  const child = await insertTaskRow({ clientId: client.id, parentId: row.id, title: "Nova", status: "awaiting_client", dueAt: "2020-01-02T15:00:00Z" });
  await db.update(tasks).set({ assigneeId: user.id }).where(eq(tasks.id, child.id));
  expect(await register()).toMatchObject({ ok: false, error: expect.stringContaining("assuntos mudaram") });
  await db.update(tasks).set({ dueAt: null }).where(eq(tasks.id, child.id));
  const result = await register();
  if (!result.ok) throw Error(result.error);
  const undo = () => actions.undoClientChaseAction(result.data.eventIds);
  await db.update(tasks).set({ assigneeId: null }).where(eq(tasks.id, row.id));
  if (role === "member") expect(await undo()).toMatchObject({ ok: false });
  await db.update(tasks).set({ assigneeId: user.id }).where(eq(tasks.id, row.id));
  expect(await undo()).toMatchObject({ ok: true });
  expect(await undo()).toMatchObject({ ok: false });
});
