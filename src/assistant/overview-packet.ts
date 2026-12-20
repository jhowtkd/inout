import { and, eq, isNull, sql } from "drizzle-orm";
import { addDaysKey, formatDayKeyCompact, monthKeyOf, previousDayKey } from "@/agent/calendar";
import { dailyTotals, isOpenStatus, listAdAccounts, listAgentAlerts, listTasksForSearch } from "@/data";
import type { DbTransaction } from "@/db/client";
import { clients, tasks as assignments } from "@/db/schema";
import { clip } from "./text";
import { accountTotals, flatten, page, taskDeadline } from "./tools";

function short(value: string, limit = 80) {
  const clean = value.replace(/\S+/gu, word => word.includes("@") ? "[e-mail]" : word)
    .replace(/\s+/gu, " ").trim();
  return clip(clean, limit);
}

// All assignments confer client scope, even without a deadline or outside the displayed sample.
export async function overviewScope(db: DbTransaction, userId: string, admin: boolean) {
  const client = { id: clients.id, name: clients.name };
  if (admin) {
    const scope = await db.select(client).from(clients).where(isNull(clients.archivedAt)).orderBy(clients.id);
    return { scope, taskIds: [] };
  }

  const scope = await db.select({ ...client, taskIds: sql<string[]>`array_agg(${assignments.id})` })
    .from(clients).innerJoin(assignments, eq(assignments.clientId, clients.id))
    .where(and(isNull(clients.archivedAt), eq(assignments.assigneeId, userId)))
    .groupBy(clients.id).orderBy(clients.id);
  return { scope, taskIds: scope.flatMap(c => c.taskIds).sort() };
}

export async function collectOverview(
  db: DbTransaction, userId: string, admin: boolean, today: string, scope: Awaited<ReturnType<typeof overviewScope>>["scope"],
) {
  const sunday = addDaysKey(today, (7 - new Date(today).getUTCDay()) % 7);
  const empty = !admin && !scope.length;
  const roots = empty ? [] : await listTasksForSearch(admin ? undefined : scope.map(c => c.id), db, {
    openOnly: true, to: sunday,
  });
  const tasks = roots.flatMap(flatten).filter(t => admin || t.assigneeId === userId);
  const byClient = new Map(scope.map(c => [c.id, {
    client: short(c.name), overdue: 0, critical: 0, otherAlerts: 0,
  }]));

  const deadlines = tasks.flatMap(t => {
    const { due, status } = taskDeadline(t);
    if (!due || due > sunday || !isOpenStatus(status)) return [];
    const owner = byClient.get(t.client.id);
    if (!owner) return [];
    if (due < today) owner.overdue++;
    return [{ client: owner.client, code: short(t.code, 32), title: short(t.title, 120), due }];
  });
  // The latest misses come first, so the cut keeps the ones that can still be caught up.
  const late = deadlines.filter(t => t.due < today)
    .sort((a, b) => b.due.localeCompare(a.due) || a.code.localeCompare(b.code));

  const alerts = empty ? [] : (await listAgentAlerts({ state: "open" }, {}, db)).flatMap(a => {
    const owner = a.clientId ? byClient.get(a.clientId) : undefined;
    if (!owner && !(admin && !a.clientId)) return [];
    if (owner) {
      if (a.severity === "critical") owner.critical++;
      else owner.otherAlerts++;
    }
    return [{ client: owner?.client ?? null, severity: a.severity, title: short(a.title, 120),
      account: a.accountName ? short(a.accountName) : null }];
  });

  const month = monthKeyOf(today);
  const firstDay = month + "-01";
  const yesterday = previousDayKey(today);
  const through = yesterday >= firstDay ? yesterday : null;
  const accounts = empty ? [] : (await listAdAccounts(undefined, db)).filter(a =>
    a.active && a.platform === "meta" && byClient.has(a.clientId));
  const rows = !accounts.length || !through ? [] : await dailyTotals(accounts.map(a => a.id), firstDay, through, db);
  const spending = accountTotals(accounts, rows, month).map(({ name, budget, spend, asOf }, i) => ({
    client: byClient.get(accounts[i].clientId)!.client, platform: accounts[i].platform,
    account: short(name), budget, spend, asOf,
  }));

  // Pacing and inactivity already produce agent alerts; don't double count those signals.
  const attention = [...byClient.values()].map(c => ({
    ...c, score: 3 * c.critical + 2 * c.overdue + c.otherAlerts,
  })).filter(c => c.score > 0).sort((a, b) => b.score - a.score || a.client.localeCompare(b.client, "pt-BR"));

  return {
    today, sunday, overdue: page(late, 10),
    thisWeek: page(deadlines.filter(t => t.due >= today)
      .sort((a, b) => a.due.localeCompare(b.due) || a.code.localeCompare(b.code)), 10),
    alerts: page(alerts, 10), month, through, currency: "BRL", spending: page(spending, 20),
    attention: page(attention, 10),
  };
}

export type OverviewPacket = Awaited<ReturnType<typeof collectOverview>>;

const money = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });

function section<T>(
  title: string, { items, total }: { items: T[]; total: number }, line: (item: T) => string, cut?: string,
) {
  const count = total <= items.length ? total
    : cut ? `${total}; as ${items.length} ${cut}` : `${items.length} de ${total}`;
  return [`# ${title} (${count})`, ...items.map(item => "- " + line(item).replace(/[\\`*_{}[\]()<>#!|~]/g, "\\$&"))].join("\n");
}

export function simpleOverview(p: OverviewPacket) {
  const day = (key: string) => formatDayKeyCompact(key, p.today);
  const task = (t: OverviewPacket["overdue"]["items"][number]) => `${day(t.due)} · ${t.client}: ${t.title} (${t.code})`;
  const severity = { critical: "Crítico", warning: "Atenção", info: "Informação" };
  return [
    `Referente a ${p.today.slice(8, 10)}/${p.today.slice(5, 7)}/${p.today.slice(0, 4)} (fuso America/Sao_Paulo).`,
    // A packet saved before the latest misses came first holds the oldest ones: claim nothing about those.
    section("Atrasadas", p.overdue, task,
      p.overdue.items.every((t, i, all) => i === 0 || all[i - 1].due >= t.due) ? "mais recentes" : undefined),
    section("Até domingo", p.thisWeek, task, "de prazo mais próximo"),
    section("Alertas abertos", p.alerts, a =>
      [severity[a.severity], a.client, a.account, a.title].filter(Boolean).join(" · ")),
    section("Gasto do mês", p.spending, a =>
      `${a.client} · ${a.account} (${a.platform}): ` +
      (a.spend === null ? "sem dados" : `${money.format(a.spend)} até ${a.asOf ? day(a.asOf) : "?"}`) +
      (a.budget === null ? "" : ` · verba ${money.format(a.budget)}`)),
    section("Clientes que precisam de atenção", p.attention, c =>
      `${c.client} · atrasadas: ${c.overdue}, alertas críticos: ${c.critical}, demais alertas: ${c.otherAlerts}`),
  ].join("\n\n");
}
