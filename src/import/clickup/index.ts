import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import type { Database, DbTransaction } from "@/db/client";
import type { ClickUpTask, ParsedExport } from "./csv";
import { directory, resolveUsers, type Placement } from "./directory";
import { frontName, nameKey, renderDescription } from "./fields";
import type { PeopleFile } from "./people";
import type { ImportReport } from "./report";
import { currentTasks, saveTasks, type WriteTask } from "./store";

interface Options {
  people?: PeopleFile;
  dryRun?: boolean;
  writeReport?: (report: ImportReport) => Promise<void>;
}

interface Node extends Placement {
  id: string;
  parentId: string | null;
}

function count(counts: Record<string, number>, key: string) {
  counts[key] = (counts[key] ?? 0) + 1;
}

async function run(tx: DbTransaction, input: ParsedExport, people: PeopleFile | undefined, report: ImportReport) {
  // This is a cutover job. Serialize imports and block concurrent writes from lookup to commit;
  // ordinary reads can continue. In particular there is no gap between edit detection and update.
  await tx.execute(sql`lock table users, clients, workstreams, tasks, task_events in share row exclusive mode`);
  const owners = await resolveUsers(tx, people, report);
  const places = await directory(tx, report);
  const existing = await currentTasks(tx);
  const byRef = new Map(existing.map(row => [row.ref, row]));
  const nodes = new Map<string, Node>(existing.map(row => [row.id, row]));
  const next = new Map<string, number>();
  for (const row of existing) {
    const key = row.parentId ?? row.status;
    next.set(key, Math.max(next.get(key) ?? 0, row.position + 1));
  }

  const children = new Map<string, ClickUpTask[]>();
  const queue: ClickUpTask[] = [];
  const pending = new Map(input.tasks.map(row => [row.id, row]));
  const resolved = new Map<string, Node>();
  const writes: WriteTask[] = [];
  function refuse(row: ClickUpTask, reason: string) {
    report.refused.push({ record: row.record, id: row.id, reason });
  }

  for (const row of input.tasks) {
    if (!row.parentId) queue.push(row);
    else {
      const list = children.get(row.parentId) ?? [];
      list.push(row);
      children.set(row.parentId, list);
    }
  }
  // Breadth first, independent of file order. Even a refused parent releases its children
  // for explicit refusal rather than turning them into roots.
  for (const row of queue) {
    pending.delete(row.id);
    for (const child of children.get(row.id) ?? []) queue.push(child);
    const old = byRef.get(row.id);
    if (old?.edited) {
      resolved.set(row.id, old);
      report.tasks.kept.push(row.id);
      continue;
    }
    const invalid = row.unreadable.filter(field => field !== "folder");
    if (invalid.length) {
      refuse(row, "JSON inválido: " + invalid.join(", "));
      continue;
    }
    const client = row.folderPath?.[0] ?? "";
    const front = frontName(row.folderPath ?? [], row.listName) ?? "";
    let place: Placement;
    let parentId = null;
    if (row.parentId) {
      let parent = resolved.get(row.parentId);
      if (!parent) {
        refuse(row, "pai ausente ou recusado");
        continue;
      }
      if (places.archivedClients.has(parent.clientId)) {
        refuse(row, "cliente do pai arquivado");
        continue;
      }
      // Root = 0. If the parent already sits at depth 2, share its parent (depth 1)
      // so every deeper descendant is visible as a grandchild in the Hub.
      if (parent.parentId && nodes.get(parent.parentId)?.parentId) {
        parent = nodes.get(parent.parentId)!;
        report.flattened.push(row.id);
      }
      if (!places.matches(parent, client, front)) report.inheritedDifferences.push(row.id);
      place = { clientId: parent.clientId, workstreamId: parent.workstreamId };
      parentId = parent.id;
    } else {
      const location = places.locate(client, front);
      if (typeof location === "string") {
        refuse(row, location);
        continue;
      }
      place = location;
    }

    for (const name of row.assignees) {
      if (!owners.has(nameKey(name))) count(report.missingUsers, name);
    }
    if (!row.statusKnown) count(report.unknownStatuses, row.statusText);
    const group = parentId ?? row.status;
    const sameGroup = old && (old.parentId ?? old.status) === group;
    const position = sameGroup ? old.position : next.get(group) ?? 0;
    if (!sameGroup) next.set(group, position + 1);
    const task: WriteTask = {
      ...place, parentId, position,
      id: old?.id ?? randomUUID(),
      ref: row.id,
      title: row.title,
      description: renderDescription({ ...row, unknownStatus: row.statusKnown ? null : row.statusText }),
      status: row.status,
      priority: row.priority,
      assigneeId: row.assignees[0] ? owners.get(nameKey(row.assignees[0])) ?? null : null,
      createdAt: row.createdAt,
      dueAt: row.dueAt,
      isNew: !old,
    };
    report.tasks[old ? "updated" : "created"]++;
    nodes.set(task.id, task);
    resolved.set(row.id, task);
    writes.push(task);
  }
  for (const row of pending.values()) refuse(row, "pai ausente, recusado ou ciclo na hierarquia");
  await places.save();
  await saveTasks(tx, writes, report.dryRun);
}

export async function importClickUp(db: Database, input: ParsedExport, options: Options = {}): Promise<ImportReport> {
  const report: ImportReport = {
    dryRun: options.dryRun ?? false, records: input.records,
    clients: { created: [], found: [] }, workstreams: { created: [], found: [] },
    usersCreated: 0, tasks: { created: 0, updated: 0, kept: [] },
    unknownStatuses: Object.create(null), missingUsers: Object.create(null),
    flattened: [], inheritedDifferences: [],
    refused: [...input.refused], refusedPeople: options.people?.refused ?? [],
  };
  const rehearsal = new Error("ensaio");
  try {
    await db.transaction(async tx => {
      await run(tx, input, options.people, report);
      await options.writeReport?.(report);
      if (report.dryRun) throw rehearsal;
    });
  } catch (error) {
    if (error !== rehearsal) throw error;
  }
  return report;
}
