import { sql } from "drizzle-orm";
import type { DbTransaction } from "@/db/client";
import { tasks } from "@/db/schema";
import { ClickUpFileError } from "./csv";
import type { Placement } from "./directory";
import { IMPORT_ACTOR_LABEL, type ImportedPriority, type ImportedStatus } from "./fields";

export async function currentTasks(tx: DbTransaction) {
  // Compare in Postgres (microseconds). An edit with the same timestamp still has its event.
  return tx.select({
    id: tasks.id,
    ref: tasks.externalRef,
    clientId: tasks.clientId,
    workstreamId: tasks.workstreamId,
    parentId: tasks.parentId,
    position: tasks.position,
    status: tasks.status,
    edited: sql<boolean>`external_synced_at is distinct from updated_at or exists (
      select 1 from task_events e where e.task_id = tasks.id and
        (e.actor_type <> 'system' or e.kind <> 'created' or e.actor_label is distinct from ${IMPORT_ACTOR_LABEL})
    )`,
  }).from(tasks);
}

export interface WriteTask extends Placement {
  id: string;
  ref: string;
  parentId: string | null;
  title: string;
  description: string | null;
  status: ImportedStatus;
  priority: ImportedPriority;
  assigneeId: string | null;
  dueAt: Date | null;
  createdAt: Date;
  position: number;
  isNew: boolean;
}

// One parameter per batch. Parents precede children; new parents are inserted before any reparenting.
// Identity sequences do not roll back: use temporary negative numbers in rehearsals only.
export async function saveTasks(tx: DbTransaction, rows: WriteTask[], dryRun: boolean) {
  for (const isNew of [true, false]) {
    const group = rows.filter(row => row.isNew === isNew);
    for (let offset = 0; offset < group.length; offset += 500) {
      const data = JSON.stringify(group.slice(offset, offset + 500));
      const batch = sql`with batch as (
        select * from jsonb_to_recordset(${data}::jsonb) as b(
          id uuid, ref text, "parentId" uuid, "clientId" uuid, "workstreamId" uuid,
          title text, description text, status task_status, priority task_priority,
          "assigneeId" uuid, "dueAt" timestamptz, "createdAt" timestamptz, position int
        )
      )`;
      if (isNew) {
        await tx.execute(sql`${batch}, inserted as (
          insert into tasks (id, external_ref, parent_id, client_id, workstream_id, title, description,
            status, priority, assignee_id, due_at, created_at, position, updated_at, external_synced_at
            ${dryRun ? sql`, number` : sql.empty()})
          ${dryRun ? sql`overriding system value` : sql.empty()}
          select id, ref, "parentId", "clientId", "workstreamId", title, description, status, priority,
            "assigneeId", "dueAt", "createdAt", position, now(), now()
            ${dryRun ? sql`, -(${offset}::int + row_number() over ())` : sql.empty()}
          from batch returning id, created_at
        )
        insert into task_events (task_id, actor_type, actor_label, kind, created_at)
        select id, 'system', ${IMPORT_ACTOR_LABEL}, 'created', created_at from inserted`);
      } else {
        await tx.execute(sql`${batch}, changed as (
          update tasks t set parent_id=b."parentId", client_id=b."clientId", workstream_id=b."workstreamId",
            title=b.title, description=b.description, status=b.status, priority=b.priority, position=b.position,
            assignee_id=b."assigneeId", due_at=b."dueAt", created_at=b."createdAt",
            updated_at=now(), external_synced_at=now()
          from batch b where t.id=b.id returning t.id, t.created_at
        )
        update task_events e set created_at=c.created_at from changed c
        where e.task_id=c.id and e.kind='created' and e.actor_type='system'
          and e.actor_label=${IMPORT_ACTOR_LABEL} and e.created_at <> c.created_at`);
      }
    }
  }

  // A move can conflict with a kept child, or a child absent from a newer export.
  // Never "fix" that by changing a protected row or leaving a broken tree.
  const conflicts = await tx.execute(sql`
    select 1 from tasks child join tasks parent on parent.id=child.parent_id
    left join tasks grandparent on grandparent.id=parent.parent_id
    where child.client_id <> parent.client_id or child.workstream_id is distinct from parent.workstream_id
       or grandparent.parent_id is not null limit 1`);
  if (conflicts.rows.length) {
    throw new ClickUpFileError("Hierarquia incompatível com tarefas do Hub. Confira mudanças de pai, cliente ou frente.");
  }
}
