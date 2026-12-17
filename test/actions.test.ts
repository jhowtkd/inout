import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { refresh } from "next/cache";
import {
  createActivityTypeAction,
  createClientAction,
  createTaskAction,
  createWorkstreamAction,
  deleteClientAction,
  deleteTaskAction,
  listDeadlineWarningsAction,
  listTaskEventsAction,
  reorderActivityTypesAction,
  setClientArchivedAction,
  setTaskPriorityAction,
  updateActivityTypeAction,
  updateClientAction,
  updateTaskAction,
  updateWorkstreamAction,
} from "@/app/actions";
import { closeSharedDb } from "@/db/client";
import { getClient, listActivityTypes } from "@/data";
import { taskEditorVersion } from "@/task-editor-version";
import { setUserRole } from "@/auth/role";
import { createFixtures, stubTestAuthEnv } from "./fixtures";

vi.mock("next/cache", () => ({ refresh: vi.fn() }));

// The session cookie jar: server actions read the session through next/headers, which has no request scope
// in tests, so the cookie store is stubbed per test file with the token the test chooses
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

beforeEach(async () => {
  stubTestAuthEnv();
  vi.mocked(refresh).mockClear();
  const user = await fx.createUser();
  await setUserRole(user.email, "admin");
  cookieJar.sessionToken = await fx.createSession(user.id);
});
afterEach(async () => {
  await fx.cleanup();
  cookieJar.sessionToken = undefined;
  vi.unstubAllEnvs();
});
afterAll(() => closeSharedDb());

function expectOk<T>(result: { ok: true; data: T } | { ok: false }): T {
  if (!result.ok) throw new Error(`expected ok, got ${JSON.stringify(result)}`);
  return result.data;
}

describe("server actions", () => {
  it("return the data and refresh the route on success", async () => {
    const result = await createClientAction({ name: fx.name(), slug: fx.slug(), channel: "both" });
    expect(result).toEqual({ ok: true, data: expect.objectContaining({ channel: "both" }) });
    const client = expectOk(result);
    await expect(getClient(client.id)).resolves.toEqual(client);
    expect(refresh).toHaveBeenCalledTimes(1);

    const task = expectOk(await createTaskAction({ clientId: client.id, title: "Pela action" }));
    expect(task.status).toBe("not_started");
    expect(expectOk(await updateTaskAction(task.id, { status: "briefing" }))).toMatchObject({
      id: task.id,
      status: "briefing",
    });
    expect(expectOk(await setTaskPriorityAction(task.id, "high"))).toMatchObject({ priority: "high" });
    const child = expectOk(await createTaskAction({ parentId: task.id, title: "Entrega" }));
    expect(child).toMatchObject({ parentId: task.id, clientId: client.id });
    const front = expectOk(await createWorkstreamAction({ clientId: client.id, name: "Varejo" }));
    expect(front).toMatchObject({ clientId: client.id, name: "Varejo" });
    expect(expectOk(await setClientArchivedAction(client.id, true)).archivedAt).toBeInstanceOf(Date);
    expect(refresh).toHaveBeenCalledTimes(7);
  });

  it("reads task activity without refreshing the route", async () => {
    const client = expectOk(await createClientAction({ name: fx.name(), slug: fx.slug() }));
    const task = expectOk(await createTaskAction({ clientId: client.id, title: "Antes" }));
    vi.mocked(refresh).mockClear();
    const updated = expectOk(await updateTaskAction(task.id, { title: "Depois" }));
    expect(refresh).toHaveBeenCalledTimes(1);
    const first = expectOk(await listTaskEventsAction(task.id, undefined, 1));
    expect(first.version).toBe(taskEditorVersion(updated.updatedAt, null, false, []));
    expect(first.events).toHaveLength(1);
    const second = expectOk(await listTaskEventsAction(task.id, first.events[0].id, 1));
    expect(second).not.toHaveProperty("version");
    expect(second.events).toHaveLength(1);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("versions the saved type and direct children without changing the parent timestamp", async () => {
    const client = expectOk(await createClientAction({ name: fx.name(), slug: fx.slug() }));
    const type = expectOk(await createActivityTypeAction({ name: fx.name(), area: "creative" }));
    const task = expectOk(await createTaskAction({ clientId: client.id, title: "Mãe", activityTypeId: type.id }));
    const version = async () => expectOk(await listTaskEventsAction(task.id)).version;
    const initial = await version();
    expect(initial).toBe(taskEditorVersion(task.updatedAt, type, false, []));

    const review = expectOk(await updateActivityTypeAction(type.id, { skipsInternalReview: true }));
    const skipped = await version();
    expect(skipped).not.toBe(initial);
    expect(skipped).toBe(taskEditorVersion(task.updatedAt, review, false, []));
    const umbrella = expectOk(await updateActivityTypeAction(type.id, { isUmbrella: true }));
    const changed = await version();
    expect(changed).not.toBe(skipped);
    expect(changed).toBe(taskEditorVersion(task.updatedAt, umbrella, false, []));
    expectOk(await updateActivityTypeAction(type.id, { archived: true }));
    const archived = await version();
    expect(archived).not.toBe(changed);
    expect(archived).toBe(taskEditorVersion(task.updatedAt, umbrella, true, []));

    const child = expectOk(await createTaskAction({ parentId: task.id, title: "Entrega" }));
    expectOk(await createTaskAction({ parentId: child.id, title: "Etapa" }));
    const withChild = await version();
    expect(withChild).not.toBe(archived);
    expect(withChild).toBe(taskEditorVersion(task.updatedAt, umbrella, true, [child.id]));
  });

  it("reports deletion only on the first page, even with an orphaned cursor", async () => {
    const client = expectOk(await createClientAction({ name: fx.name(), slug: fx.slug() }));
    const task = expectOk(await createTaskAction({ clientId: client.id, title: "Excluída" }));
    const first = expectOk(await listTaskEventsAction(task.id));
    expectOk(await deleteTaskAction(task.id));
    vi.mocked(refresh).mockClear();
    expect(expectOk(await listTaskEventsAction(task.id))).toEqual({ events: [], version: null });
    expect(expectOk(await listTaskEventsAction(task.id, first.events[0].id))).toEqual({ events: [] });
    expect(refresh).not.toHaveBeenCalled();
  });

  it("reorders the activity types", async () => {
    for (let attempt = 0; attempt < 20; attempt += 1) {
      const before = (await listActivityTypes()).map((type) => type.id);
      expect(before.length).toBeGreaterThanOrEqual(20);
      const result = await reorderActivityTypesAction([...before].reverse());
      if (!result.ok) continue;
      expect(result.data.map((type) => type.id)).toEqual([...before].reverse());
      await fx.reverseCatalogueOrder();
      return;
    }
    throw new Error("reorder never saw a quiet catalogue");
  });

  it("return null data for deletions", async () => {
    const client = expectOk(await createClientAction({ name: fx.name(), slug: fx.slug() }));
    await expect(deleteClientAction(client.id)).resolves.toEqual({ ok: true, data: null });
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it("turn a validation error into a result with field errors, without throwing or refreshing", async () => {
    const result = await createClientAction({ name: "  ", channel: "tiktok" } as never);
    expect(result).toEqual({
      ok: false,
      error: expect.any(String),
      fieldErrors: { name: expect.any(String), channel: expect.any(String) },
    });
    expect(refresh).not.toHaveBeenCalled();
  });

  it("turn a conflict into a result with field errors, without throwing or refreshing", async () => {
    const taken = expectOk(await createClientAction({ name: fx.name(), slug: fx.slug() }));
    const other = expectOk(await createClientAction({ name: fx.name(), slug: fx.slug() }));
    vi.mocked(refresh).mockClear();

    await expect(updateClientAction(other.id, { slug: taken.slug })).resolves.toEqual({
      ok: false,
      error: expect.any(String),
      fieldErrors: { slug: expect.any(String) },
    });
    await expect(createTaskAction({ clientId: taken.id, title: "Bloqueia exclusão" })).resolves.toMatchObject({ ok: true });
    vi.mocked(refresh).mockClear();
    await expect(deleteClientAction(taken.id)).resolves.toEqual({ ok: false, error: expect.any(String), fieldErrors: {} });
    expect(refresh).not.toHaveBeenCalled();
  });

  it("refuse the catalogue actions to non-administrators, without writing anything", async () => {
    const member = await fx.createUser();
    cookieJar.sessionToken = await fx.createSession(member.id);

    // Invalid arguments on purpose: the role check runs before any validation or data access, so an action
    // that forgot it answers with a validation error (or writes) instead of forbidden
    const attempts: Array<[string, () => Promise<unknown>]> = [
      ["createActivityTypeAction", () => createActivityTypeAction(undefined as never)],
      ["updateActivityTypeAction", () => updateActivityTypeAction(undefined as never, undefined as never)],
      ["reorderActivityTypesAction", () => reorderActivityTypesAction(undefined as never)],
      ["createWorkstreamAction", () => createWorkstreamAction(undefined as never)],
      ["updateWorkstreamAction", () => updateWorkstreamAction(undefined as never, undefined as never)],
    ];
    for (const [name, action] of attempts) {
      const result = await action();
      expect(result, name).toEqual({ ok: false, error: "Apenas administradores podem fazer isso.", fieldErrors: {} });
    }
    // Ordinary actions still work for non-administrators
    const client = expectOk(await createClientAction({ name: fx.name(), slug: fx.slug() }));
    await expect(createTaskAction({ clientId: client.id, title: "De membro" })).resolves.toMatchObject({ ok: true });
  });

  it("hide unexpected errors behind a generic message", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      vi.stubEnv("PGPORT", "1");
      const result = await createClientAction({ name: fx.name(), slug: fx.slug() });
      expect(result).toEqual({ ok: false, error: "Não foi possível salvar agora. Tente de novo.", fieldErrors: {} });
      expect(consoleError).toHaveBeenCalled();
      expect(refresh).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllEnvs();
      consoleError.mockRestore();
    }
  });

  it("log only the operation and the Postgres code on unexpected errors, never client text", async () => {
    // A NUL byte passes validation and fails inside Postgres (22021); the driver message carries the query
    // parameters, so whatever the action logs must not include the title or the description
    const title = `Titulo secreto ${randomUUID()}`;
    const description = `Descricao secreta ${randomUUID()}`;
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const client = expectOk(await createClientAction({ name: fx.name(), slug: fx.slug() }));
      consoleError.mockClear();
      const nulTitle = `${title}${String.fromCharCode(0)}X`;
      const result = await createTaskAction({ clientId: client.id, title: nulTitle, description });
      expect(result).toEqual({ ok: false, error: "Não foi possível salvar agora. Tente de novo.", fieldErrors: {} });
      expect(consoleError).toHaveBeenCalled();
      const logged = consoleError.mock.calls.map((args) => args.map(String).join(" ")).join("\n");
      expect(logged).toContain("createTask");
      expect(logged).toContain("22021");
      expect(logged).not.toContain(title);
      expect(logged).not.toContain(description);
      expect(logged).not.toContain("Descricao secreta");
    } finally {
      consoleError.mockRestore();
    }
  });

  it("lists deadline warnings without refreshing the route and refuses unauthenticated calls", async () => {
    const client = expectOk(await createClientAction({ name: fx.name(), slug: fx.slug() }));
    const overdue = expectOk(
      await createTaskAction({ clientId: client.id, title: "Atrasada action", dueAt: "2020-01-02T12:00:00.000Z" }),
    );
    vi.mocked(refresh).mockClear();

    const page = expectOk(await listDeadlineWarningsAction({ filter: "overdue", limit: 100, offset: 0 }));
    expect(page.total).toBeGreaterThanOrEqual(1);
    expect(typeof page.hasMore).toBe("boolean");
    expect(page.warnings.some((warning) => warning.id === overdue.id)).toBe(true);
    expect(refresh).not.toHaveBeenCalled();

    cookieJar.sessionToken = undefined;
    await expect(listDeadlineWarningsAction()).resolves.toMatchObject({ ok: false });
  });
});
