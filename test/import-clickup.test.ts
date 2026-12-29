import { execFileSync } from "node:child_process";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { updateTask } from "@/data/tasks";
import { getDb } from "@/db/client";
import { clients, taskEvents, tasks, users, workstreams } from "@/db/schema";
import { importClickUp } from "@/import/clickup";
import { parseClickUpCsv, readClickUpFile } from "@/import/clickup/csv";
import { readPeopleFile } from "@/import/clickup/people";
import { formatReport } from "@/import/clickup/report";
import { setupAgentTestDb, teardownAgentTestDb } from "./agent-test-db";
import { configFor, signIn } from "./auth-helpers";
import { child, csvText, day, task, type ClickUpRow } from "./clickup-csv";

const sample = await readClickUpFile("test/fixtures/clickup-sample.csv");
const people = await readPeopleFile("test/fixtures/clickup-people.csv");
const db = () => getDb().db;
const parse = (...rows: ClickUpRow[]) => parseClickUpCsv(csvText(rows));
beforeAll(() => setupAgentTestDb("clickup"));
afterAll(teardownAgentTestDb);
beforeEach(async () => {
  await db().execute(sql`truncate users, clients cascade`);
});

async function imported() {
  const all = await db().select().from(tasks);
  return new Map(all.map(row => [row.externalRef!, row]));
}

async function expectEmpty() {
  for (const table of [tasks, taskEvents, clients, workstreams, users]) {
    expect(await db().select().from(table)).toEqual([]);
  }
}

it("imports unordered families at depth <= 2, using the parent's placement, dates and one creation event", async () => {
  const result = await importClickUp(db(), { ...sample, tasks: [...sample.tasks].reverse() }, { people });
  expect(result.tasks).toEqual({ created: 18, updated: 0, kept: [] });
  expect(result.flattened).toEqual(["86aa00004", "86aa00005", "86aa00006"]);
  expect(result.inheritedDifferences).toEqual(["86aa0000a"]);
  expect(result.unknownStatuses).toEqual({ "aprovado pelo jurídico": 1 });
  expect(result.missingUsers).toEqual({ "Pessoa Quatro": 1 });
  const rows = await imported();
  const root = rows.get("86aa00001")!;
  expect(root).toMatchObject({
    parentId: null, status: "todo", priority: "high",
    createdAt: new Date(1790942400000), dueAt: new Date(1797768000000),
  });
  expect(root.description).toContain("## Do ClickUp");
  expect(root.description).toContain("Pessoa Um, Pessoa Dois");
  expect(root.description).toContain("Podemos usar a arte antiga");
  expect(rows.get("86aa00009")?.description).toContain("aprovado pelo jurídico");
  const second = rows.get("86aa00002")!;
  expect(second.parentId).toBe(root.id);
  for (const ref of ["86aa00003", ...result.flattened]) {
    expect(rows.get(ref)).toMatchObject({ parentId: second.id, clientId: root.clientId, workstreamId: root.workstreamId });
  }
  expect(rows.get("86aa0000a")).toMatchObject({
    parentId: rows.get("86aa00008")!.id, clientId: root.clientId, workstreamId: root.workstreamId,
  });
  const events = await db().select().from(taskEvents);
  expect(events).toHaveLength(18);
  for (const row of rows.values()) {
    expect(events.find(e => e.taskId === row.id)).toMatchObject({
      kind: "created", actorType: "system", actorLabel: "Importação ClickUp", createdAt: row.createdAt,
    });
  }
  const accounts = await db().select().from(users);
  expect(accounts).toHaveLength(4);
  expect(accounts.find(user => user.id === root.assigneeId)).toMatchObject({
    name: "Pessoa Um", email: "pessoa.um@example.com", role: "member", googleSub: null,
  });
  expect(rows.get("86aa00008")!.assigneeId).toBeNull();
  const resultLogin = await signIn(configFor("example.com,example.org"), {
    sub: "exemplo-um", email: "pessoa.um@example.com",
  });
  expect(resultLogin.ok).toBe(true);
  expect(await db().select().from(users).where(eq(users.googleSub, "exemplo-um"))).toMatchObject([{ id: root.assigneeId }]);
});

it("matches names within the client, avoids slug collisions and reuses an existing account", async () => {
  const [client] = await db().insert(clients).values({ name: "CLIENTE  ÁLFA", slug: "cliente-beta" }).returning();
  const [front] = await db().insert(workstreams).values({ clientId: client.id, name: "REDES SOCIAIS" }).returning();
  const [account] = await db().insert(users).values({
    email: "PESSOA.UM@example.com", role: "admin", googleSub: "exemplo-dois",
  }).returning();
  const first = await importClickUp(db(), sample, { people });
  expect(first.clients).toEqual({ created: ["Cliente Beta", "Cliente Gama"], found: [client.name] });
  expect(first.workstreams.found).toEqual([client.name + " / REDES SOCIAIS"]);
  expect(first.workstreams.created).toContain("Cliente Beta / Campanhas / Verão 2027");
  expect(first.usersCreated).toBe(3);
  const original = (await imported()).get("86aa00001")!;
  expect(original).toMatchObject({ clientId: client.id, workstreamId: front.id, assigneeId: account.id });
  const second = await importClickUp(db(), sample, { people });
  expect(second.tasks).toEqual({ created: 0, updated: 18, kept: [] });
  expect(second.usersCreated).toBe(0);
  expect(second.clients.found).toHaveLength(3);
  expect(second.workstreams.found).toHaveLength(4);
  expect((await imported()).get("86aa00001")!.id).toBe(original.id);
  expect(await db().select().from(taskEvents)).toHaveLength(18);
  expect(await db().select().from(users).where(eq(users.id, account.id))).toEqual([account]);
});

it("updates changed fields and parent without deleting omitted tasks", async () => {
  await importClickUp(db(), sample, { people });
  const original = (await imported()).get("86aa00002")!;
  const parent = task({ "List Name": "Redes Sociais" });
  const newer = child(parent, {
    "Task ID": original.externalRef!, "Task Name": "Título novo", "Date Created": day(1),
    "Task Content": "Descrição nova", "Due Date": "", Priority: "1", Status: "complete", Assignees: "[Pessoa Um]",
  });
  const result = await importClickUp(db(), parse(newer, parent));
  expect(result.tasks).toEqual({ created: 1, updated: 1, kept: [] });
  const all = await imported();
  expect(all.size).toBe(19);
  expect(all.get(original.externalRef!)).toMatchObject({
    id: original.id, parentId: all.get(parent["Task ID"]!)!.id, title: "Título novo",
    status: "done", priority: "urgent", createdAt: new Date(Number(day(1))), dueAt: null, assigneeId: null,
    description: expect.stringContaining("Descrição nova"),
  });
  expect(await db().select().from(taskEvents).where(eq(taskEvents.taskId, original.id)))
    .toMatchObject([{ createdAt: new Date(Number(day(1))) }]);
});

it("preserves paragraphs, literal escapes and paths from CSV to storage", async () => {
  const content = 'Primeiro parágrafo.\n\nCódigo: const pausa = "a\\nb";\nAbra C:\\pasta\\arquivo.txt';
  const row = task({ "Task Content": content });
  const input = parse(row);
  expect(input.tasks[0]?.content).toBe(content);
  await importClickUp(db(), input);
  expect((await imported()).get(row["Task ID"]!)?.description).toBe(
    `${content}\n\n---\n\n## Do ClickUp\n\n- Tarefa original: ${row["Task Link"]}`,
  );
});

it("keeps a long imported description editable and preserves the edit on reimport", async () => {
  const input = parse(task({ "Task Content": "Texto longo ".repeat(1600) }));
  await importClickUp(db(), input);
  const [row] = (await imported()).values();
  const description = row!.description + "\nRevisado";
  expect(description.length).toBeGreaterThan(19000);
  await updateTask(row!.id, { description });
  expect((await importClickUp(db(), input)).tasks.kept).toEqual([row!.externalRef]);
  expect((await imported()).get(row!.externalRef!)?.description).toBe(description);
  await expect(updateTask(row!.id, { description: "x".repeat(25001) })).rejects.toThrow();
});

it("allows same-length corrections to oversized imported fields without discarding history", async () => {
  const input = parse(task({ "Task Name": "A".repeat(205), "Task Content": "B".repeat(26000) }));
  await importClickUp(db(), input);
  const [row] = (await imported()).values();
  const title = "X" + row!.title.slice(1);
  const description = "Y" + row!.description!.slice(1);
  await updateTask(row!.id, { title });
  await updateTask(row!.id, { description });
  await expect(updateTask(row!.id, { title: title + "!" })).rejects.toMatchObject({ code: "invalid_input" });
  await expect(updateTask(row!.id, { description: description + "!" })).rejects.toMatchObject({ code: "invalid_input" });
  await importClickUp(db(), input);
  expect((await imported()).get(row!.externalRef!)).toMatchObject({ title, description });
});

it("protects edits by event even at equal timestamps, and by timestamp even without an event", async () => {
  await importClickUp(db(), sample);
  const existing = await imported();
  const one = existing.get("86aa00001")!;
  const two = existing.get("86aa00002")!;
  await updateTask(one.id, { title: "Editada no Hub" });
  await db().execute(sql`update tasks set updated_at=external_synced_at where id=${one.id}`);
  await db().execute(sql`update tasks set title='Outra edição', updated_at=external_synced_at+interval '1 microsecond' where id=${two.id}`);
  const result = await importClickUp(db(), sample, { people });
  expect(result.tasks.kept).toEqual([one.externalRef, two.externalRef]);
  const after = await imported();
  expect(after.get(one.externalRef!)?.title).toBe("Editada no Hub");
  expect(after.get(two.externalRef!)?.title).toBe("Outra edição");
});

it("does real writes in rehearsal but leaves neither rows nor consumed task numbers", async () => {
  const sequence = () => db().execute(sql`select last_value, is_called from tasks_number_seq`);
  const before = await sequence();
  const result = await importClickUp(db(), sample, { people, dryRun: true });
  expect(result.tasks.created).toBe(18);
  expect((await sequence()).rows).toEqual(before.rows);
  await expectEmpty();
});

it("rolls back earlier batches and all related tables on a late database error", async () => {
  const input = parse(...Array.from({ length: 510 }, () => task()), task({ "Task ID": "falha" }));
  await db().execute(sql`alter table tasks add constraint simulated_failure check (external_ref <> 'falha')`);
  try {
    await expect(importClickUp(db(), input, { people })).rejects.toThrow();
    await expectEmpty();
  } finally {
    await db().execute(sql`alter table tasks drop constraint simulated_failure`);
  }
});

it("reports refusals and missing people without exposing task or comment content in text or JSON", async () => {
  const input = parse(task({ "Task ID": "ciclo", "Parent ID": "ciclo" }), task({ "Task Name": "" }),
    task({ "Task ID": "extra", Assignees: "[Pessoa Quatro,Pessoa Dois]" }));
  const result = await importClickUp(db(), input, { people });
  expect(result.refused).toHaveLength(2);
  expect(result.missingUsers).toEqual({ "Pessoa Quatro": 1 });
  expect((await imported()).get("extra")!.assigneeId).toBeNull();
  const report = await importClickUp(db(), sample);
  expect(report.missingUsers["Pessoa Um"]).toBe(5);
  for (const output of [formatReport(report), JSON.stringify(report)]) {
    for (const row of sample.tasks) {
      expect(output).not.toContain(row.title);
      expect(output).not.toContain(row.link);
      if (row.content) expect(output).not.toContain(row.content.slice(0, 15));
      for (const comment of row.comments) {
        expect(output).not.toContain(comment.author);
        expect(output).not.toContain(comment.text.slice(0, 15));
      }
    }
  }
});

it("aborts a move that would break inheritance for an edited child", async () => {
  const parent = task();
  const leaf = child(parent);
  await importClickUp(db(), parse(parent, leaf));
  const before = await imported();
  await updateTask(before.get(leaf["Task ID"]!)!.id, { title: "Editada" });
  await expect(importClickUp(db(), parse({ ...parent, "List Name": "Lista Dois" }, leaf)))
    .rejects.toThrow("Hierarquia incompatível");
  const after = await imported();
  expect(after.get(parent["Task ID"]!)).toEqual(before.get(parent["Task ID"]!));
  expect(after.get(leaf["Task ID"]!)!.title).toBe("Editada");
});

it("refuses a missing client without promoting a subfolder or moving an existing family", async () => {
  const root = task({ "Folder Name/Path": '["Cliente Alfa","Cliente Beta"]' });
  const leaf = child(root);
  await importClickUp(db(), parse(root, leaf, task({ "Folder Name/Path": '["Cliente Beta"]' })));
  const before = await imported();
  const damaged = { "Folder Name/Path": '["  ","Cliente Beta"]' };
  const result = await importClickUp(db(), parse({ ...root, ...damaged }, { ...leaf, ...damaged }));
  expect(result.refused.map(row => row.id)).toEqual([root["Task ID"], leaf["Task ID"]]);
  expect(await imported()).toEqual(before);
});

it("ignores spaces only for clients and refuses ambiguous matches", async () => {
  const root = task();
  await importClickUp(db(), parse(root));
  const compact = task({ "Folder Name/Path": '["ClienteAlfa"]' });
  const result = await importClickUp(db(), parse(compact, child(compact, { "Folder Name/Path": '["Cliente Alfa"]' })));
  expect(result.clients).toEqual({ created: [], found: ["Cliente Alfa"] });
  expect(result.inheritedDifferences).toEqual([]);
  await db().insert(clients).values({ name: "ClienteAlfa", slug: "outro-alfa" });
  expect((await importClickUp(db(), parse(task()))).refused[0]?.reason).toBe("nome de cliente ambíguo");
});

it("keeps composed emoji in both the approved copy and its comment", async () => {
  const text = "👩‍💻 🏳️‍🌈";
  const row = task({ "Task Content": text, Comments: JSON.stringify([{ text }]) });
  await importClickUp(db(), parse(row));
  expect((await imported()).get(row["Task ID"]!)?.description?.split(text)).toHaveLength(3);
});

it("refuses new children when the preserved parent belongs to an archived client", async () => {
  const root = task();
  await importClickUp(db(), parse(root));
  const parent = (await imported()).get(root["Task ID"]!)!;
  await updateTask(parent.id, { title: "Revisada" });
  await db().update(clients).set({ archivedAt: new Date() }).where(eq(clients.id, parent.clientId));
  const result = await importClickUp(db(), parse(root, child(root)));
  expect(result.refused[0]?.reason).toBe("cliente do pai arquivado");
  expect((await imported()).size).toBe(1);
});

it("passes --dry-run from the CLI to the transaction without consuming numbers", async () => {
  const sequence = () => db().execute(sql`select last_value, is_called from tasks_number_seq`);
  const before = await sequence();
  const output = execFileSync(process.execPath, [
    "--import", "tsx", "src/import/clickup-cli.ts", "test/fixtures/clickup-sample.csv",
    "--people", "test/fixtures/clickup-people.csv", "--dry-run",
  ], { encoding: "utf8", env: { ...process.env }, timeout: 15000 });
  expect(output).toContain("ensaio (sem gravar)");
  expect(output).toContain("Tarefas criadas: 18");
  await expectEmpty();
  expect((await sequence()).rows).toEqual(before.rows);
}, 20000);
