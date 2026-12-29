import { z } from "zod";
import { addDaysKey, AGENT_TIME_ZONE, monthKeyOf, previousDayKey, toAgentDayKey } from "@/agent/calendar";
import { clip } from "./text";
import {
  authorsFor, dailyTotals, getClient, getTask, isDataError, isOpenStatus, listActiveAdCounts, listActiveClientRefs, listAdAccounts,
  listAgentAlerts, listTaskEvents, listTasksForSearch, listWorkstreams, TASK_PRIORITIES, TASK_STATUSES,
  type TaskForSearch, type TaskStatus, type AdAccountWithBudgets,
} from "@/data";

type Context = { userId: string; today: string };
const text = z.string().trim().min(1).max(200).refine(s => !s.includes("\0"));
const client = text.describe("Nome ou slug do cliente");
const day = z.iso.date().refine(value => !value.startsWith("0000"));
const search = z.strictObject({
  client: client.optional(),
  front: text.describe("Nome ou id da frente").optional(),
  assignee: text.describe("eu, nome ou email").optional(),
  status: z.enum(TASK_STATUSES).optional(),
  priority: z.enum(TASK_PRIORITIES).optional(),
  from: day.optional(),
  to: day.optional(),
  overdue: z.boolean().optional(),
  openOnly: z.boolean().optional(),
  title: z.string().trim().max(200).refine(s => !s.includes("\0")).optional(),
});
const spend = z.strictObject({
  client: client.optional(),
  account: text.describe("Nome ou ID da conta").optional(),
  from: day,
  to: day,
}).refine(a => !!(a.client || a.account));

function fold(value: string) {
  return value.trim().normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

async function resolveClient(name: string) {
  const key = fold(name);
  const clients = await listActiveClientRefs();
  const bySlug = clients.find(c => fold(c.slug) === key);
  if (bySlug) return bySlug;
  const exact = clients.filter(c => fold(c.name) === key);
  const matches = exact.length ? exact : clients.filter(c => fold(c.name).includes(key));
  if (matches.length !== 1) return {
    error: matches.length ? "Cliente ambíguo, peça o slug" : "Cliente não encontrado",
    slugs: matches.slice(0, 10).map(c => c.slug),
  };
  return matches[0];
}

export function flatten(task: TaskForSearch): TaskForSearch[] {
  return [task, ...task.children.flatMap(flatten)];
}

export function taskDeadline(t: Pick<TaskForSearch, "derivedStatus" | "status" | "dueAt">) {
  return { status: t.derivedStatus ?? t.status, due: t.dueAt ? toAgentDayKey(t.dueAt) : null };
}

// Both the search projection and a full TaskWithDetails (detail tool) only need these fields to build a row.
type TaskRowInput = Omit<TaskForSearch, "children" | "hasChildren"> & {
  hasChildren?: boolean;
  children: readonly unknown[];
};

async function taskRows(tasks: TaskRowInput[]) {
  const people = await authorsFor(tasks.flatMap(t => t.assigneeId ? [t.assigneeId] : []));
  return tasks.map(t => {
    const person = t.assigneeId ? people.get(t.assigneeId) : null;
    return {
      id: t.id, code: t.code, title: t.title, client: t.client.name, front: t.workstream?.name ?? null,
      ...taskDeadline(t), priority: t.priority,
      assignee: person?.name ?? person?.email ?? null,
      hasChildren: t.hasChildren || t.children.length > 0,
      assigneeId: t.assigneeId, email: person?.email, name: person?.name,
    };
  });
}

type Row = Awaited<ReturnType<typeof taskRows>>[number];

function present(row: Row) {
  const { id, code, title, client, front, status, priority, assignee, due, hasChildren } = row;
  // Imported titles can exceed the editor limit. Keep the ID and count usable.
  return {
    id, code, title: clip(title, 250),
    client, front, status, priority, assignee: typeof assignee === "string" ? clip(assignee, 120) : null, due, hasChildren,
  };
}

// Past-only lists read from the latest miss backwards; everything else from the earliest deadline on.
function compareDue(a: { due: string | null }, b: { due: string | null }, newestFirst: boolean) {
  if (!a.due || !b.due) return Number(!a.due) - Number(!b.due);
  return newestFirst ? b.due.localeCompare(a.due) : a.due.localeCompare(b.due);
}

export function byDue<T extends { due: string | null }>(items: T[], newestFirst = false) {
  return [...items].sort((a, b) => compareDue(a, b, newestFirst));
}

export function page<T>(items: T[], max = 50) {
  return { total: items.length, items: items.slice(0, max) };
}

function byAssignee(rows: Row[], value: string | undefined, userId: string) {
  if (!value) return rows;
  if (value.includes("@")) {
    const email = value.toLowerCase();
    return rows.filter(t => t.email?.toLowerCase() === email);
  }
  const name = fold(value);
  if (name === "eu") return rows.filter(t => t.assigneeId === userId);
  const exact = rows.filter(t => t.name && fold(t.name) === name);
  if (exact.length) return exact;
  const words = (s: string) => fold(s).split(/[^\p{L}\p{N}]+/u).filter(Boolean).join(" ");
  const phrase = words(name);
  return rows.filter(t => t.name && phrase && ` ${words(t.name)} `.includes(` ${phrase} `));
}

async function findTasks(a: z.infer<typeof search>, { userId, today }: Context) {
  const owner = a.client && await resolveClient(a.client);
  if (owner && "error" in owner) return owner;
  const overdueUntil = previousDayKey(today);
  const roots = await listTasksForSearch(owner ? owner.id : undefined, undefined, {
    openOnly: a.openOnly || a.overdue || undefined,
    status: a.status,
    from: a.from,
    to: a.overdue && (!a.to || a.to > overdueUntil) ? overdueUntil : a.to,
  });
  const tasks = roots.flatMap(flatten).filter(t =>
    !a.front || a.front === t.workstreamId || fold(t.workstream?.name ?? "") === fold(a.front));
  const rows = byAssignee(await taskRows(tasks), a.assignee, userId);
  const query = fold(a.title ?? "").trim();
  const parts = query ? query.split(/\s+/u) : [];
  const matches = rows.filter(t => {
    if (parts.length && fold(t.code) !== query) {
      const title = fold(t.title);
      if (!parts.every(part => title.includes(part))) return false;
    }
    if (a.status && t.status !== a.status) return false;
    if (a.priority && t.priority !== a.priority) return false;
    if ((a.openOnly || a.overdue) && !isOpenStatus(t.status)) return false;
    if (a.overdue && (!t.due || t.due >= today)) return false;
    if (a.from && (!t.due || t.due < a.from)) return false;
    if (a.to && (!t.due || t.due > a.to)) return false;
    return true;
  });
  const pastOnly = !!a.overdue || (!!a.to && a.to < today);
  // A list that looks ahead puts open work first: years of finished tasks must not fill the cap and hide it.
  const closed = (status: TaskStatus) => Number(!pastOnly && !isOpenStatus(status));
  matches.sort((x, y) => closed(x.status) - closed(y.status) || compareDue(x, y, pastOnly)
    || x.code.localeCompare(y.code, "en", { numeric: true }));
  const { total, items } = page(matches);
  return { total, order: pastOnly ? "due_desc" : "due_asc", items: items.map(present) };
}

const eventDateFormat = new Intl.DateTimeFormat("en-CA", {
  timeZone: AGENT_TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});

function formatEventAt(date: Date): string {
  const parts = eventDateFormat.formatToParts(date);
  const value = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  return `${value("year")}-${value("month")}-${value("day")} ${value("hour")}:${value("minute")}`;
}

async function detail({ id }: { id: string }) {
  const t = await getTask(id);
  const owner = await getClient(t.client.id);
  if (owner.archivedAt) return { error: "Tarefa não encontrada" };
  const [row, ...children] = await taskRows([t, ...t.children]);
  const events = await listTaskEvents(id, { limit: 20 });
  return {
    ...present(row), description: typeof t.description === "string" ? clip(t.description, 4000) : null,
    children: page(children.map(present)),
    events: events.map(e => ({
      kind: e.kind, at: formatEventAt(e.createdAt), actor: e.author?.name ?? e.author?.email ?? e.actorLabel ?? e.actorType,
      ...(e.kind === "status_changed" || e.kind === "status_reverted" ? { from: e.from, to: e.to } : {}),
    })),
  };
}

async function alerts(clientId?: string) {
  const open = await listAgentAlerts({ state: "open" });
  return page(open.filter(a => !clientId || clientId === a.clientId).map(a => ({
    title: a.title, detail: clip(a.detail, 500), severity: a.severity, client: a.clientName,
    account: a.accountName, asOf: a.dataAsOf,
  })), 20);
}

async function summary(a: { client: string }, { today }: Context) {
  const c = await resolveClient(a.client);
  if ("error" in c) return c;
  const rows = await taskRows((await listTasksForSearch(c.id)).flatMap(flatten));
  const due = rows.filter(t => isOpenStatus(t.status) && t.due);
  const end = addDaysKey(today, 6);
  return {
    client: c.name,
    counts: Object.fromEntries(TASK_STATUSES.map(s => [s, rows.filter(t => t.status === s).length])),
    overdue: { order: "due_desc", ...page(byDue(due.filter(t => t.due! < today), true).map(present), 10) },
    nextSevenDays: { order: "due_asc", ...page(byDue(due.filter(t => t.due! >= today && t.due! <= end)).map(present), 10) },
    fronts: page((await listWorkstreams(c.id)).map(f => f.name)),
    alerts: await alerts(c.id),
    accounts: page((await listAdAccounts(c.id)).map(({ name, id, platform, active }) => ({ name, id, platform, active }))),
  };
}

export function accountTotals(
  accounts: AdAccountWithBudgets[], rows: Awaited<ReturnType<typeof dailyTotals>>, month: string,
) {
  const byId = new Map(rows.map(r => [r.id, r]));
  return accounts.map(t => {
    const row = byId.get(t.id);
    const budget = t.budgets.find(b => b.month === month);
    return {
      name: t.name, id: t.id, budget: budget ? budget.budgetCents / 100 : null,
      spend: row ? row.cents / 100 : null, asOf: row?.asOf ?? null,
      impressions: row?.impressions ?? null, clicks: row?.clicks ?? null, leads: row?.leads ?? null,
    };
  });
}

async function activeAds({ client }: { client: string }, { today }: Context) {
  const owner = await resolveClient(client);
  if ("error" in owner) return owner;
  const rows = await listActiveAdCounts(owner.id);
  const unavailable = { source: "Nekt", activeAds: null };
  if (!rows.length) return { ...unavailable, error: "Cliente sem conta Meta ativa. Contagem indisponível." };
  let total = 0;
  const stamps = new Set<string>();
  for (const { count, syncedAt } of rows) {
    if (count === null || !syncedAt) return { ...unavailable, error: "Contagem indisponível na Nekt para uma ou mais contas." };
    if (toAgentDayKey(syncedAt) !== today) return { ...unavailable, error: "Contagem desatualizada na Nekt." };
    total += count;
    stamps.add(formatEventAt(syncedAt));
  }
  return { source: "Nekt", activeAds: total, syncedAt: [...stamps].sort(), timeZone: AGENT_TIME_ZONE };
}

async function adSpend(a: z.infer<typeof spend>, { today }: Context) {
  const c = a.client && await resolveClient(a.client);
  if (c && "error" in c) return c;
  const activeClientIds = c ? null : new Set((await listActiveClientRefs()).map(client => client.id));
  const accounts = (await listAdAccounts(c ? c.id : undefined)).filter(t =>
    t.platform === "meta" && (!activeClientIds || activeClientIds.has(t.clientId)) &&
    (!a.account || [t.id, t.externalAccountId, fold(t.name)].includes(fold(a.account))));
  if (!accounts.length) return { error: "Conta não encontrada" };
  if (a.account && accounts.length > 1) return { error: "Conta ambígua, peça o ID" };
  const through = a.to >= today ? previousDayKey(today) : a.to;
  const rows = await dailyTotals(accounts.map(t => t.id), a.from, through);
  const month = monthKeyOf(a.to);
  const result = accountTotals(accounts, rows, month);
  return {
    currency: "BRL", budgetMonth: month, through, accounts: page(result),
    asOf: rows.map(r => r.asOf).sort().at(-1) ?? null,
    withoutData: accounts.length - rows.length,
    total: rows.length ? {
      spend: rows.reduce((sum, r) => sum + r.cents, 0) / 100,
      impressions: rows.reduce((sum, r) => sum + r.impressions, 0),
      clicks: rows.reduce((sum, r) => sum + r.clicks, 0),
      leads: rows.some(r => r.leads === null) ? null : rows.reduce((sum, r) => sum + r.leads!, 0),
    } : null,
  };
}

// A single schema supplies both the wire contract and the server-side parser.
// strict:false on Responses preserves optional filters; strictObject rejects extras here.
function tool<T extends z.ZodObject>(name: string, description: string, schema: T,
  read: (args: z.infer<T>, ctx: Context) => Promise<unknown>) {
  const parameters = z.toJSONSchema(schema, { target: "draft-7", io: "input" });
  delete parameters.$schema;
  return {
    definition: { type: "function", name, description, parameters, strict: false },
    async run(value: unknown, ctx: Context) {
      const parsed = schema.safeParse(value);
      if (!parsed.success) return { error: "Argumentos inválidos. Confira o esquema.", fields: parsed.error.issues.map(i => i.path) };
      const { from, to } = parsed.data;
      if (from && to && from > to) return { error: "Intervalo invertido" };
      return read(parsed.data, ctx);
    },
  };
}

const registry = [
  tool("search_tasks", "Tarefas e filhas. Vencimentos inclusivos. Todas por padrão; overdue só abertas. Em title, use o código IN- completo ou partes do título em qualquer ordem, sem distinguir acentos ou maiúsculas. Informe o cliente em client. total conta todas; até 50 itens ordenados por prazo, conforme order (due_desc quando só há prazos passados; due_asc nos demais: abertas antes das concluídas e, em cada parte, sem prazo no fim).", search, findTasks),
  tool("task_detail", "Descrição, filhas e eventos recentes pelo UUID.", z.strictObject({ id: z.uuid() }), detail),
  tool("client_summary", "Status, prazos, frentes, alertas e contas.", z.strictObject({ client }), summary),
  tool("open_alerts", "Alertas abertos.", z.strictObject({ client: client.optional() }), async a => {
    if (!a.client) return alerts();
    const c = await resolveClient(a.client);
    return "error" in c ? c : alerts(c.id);
  }),
  tool("active_ads", "Quantidade de anúncios ativos no Meta Ads do cliente na última sincronização da Nekt.", z.strictObject({ client }), activeAds),
  tool("ad_spend", "Meta Ads em reais por cliente ou conta (informe ao menos um). Datas inclusivas. Verba do mês final. Até ontem.", spend, adSpend),
  tool("today", "Hoje e fuso do Hub.", z.strictObject({}), async (_, ctx) => ({
    today: ctx.today, timeZone: AGENT_TIME_ZONE,
    weekday: new Date(ctx.today).toLocaleDateString("pt-BR", { weekday: "long", timeZone: "UTC" }),
  })),
];

export const definitions = registry.map(t => t.definition);

export async function toolOutput(name: string, args: string, ctx: Context): Promise<string> {
  const entry = registry.find(t => t.definition.name === name);
  if (!entry || args.length > 4096) return JSON.stringify({ error: "Ferramenta ou argumentos inválidos" });
  try {
    const output = JSON.stringify(await entry.run(JSON.parse(args), ctx));
    return output.length <= 48000 ? output : JSON.stringify({ error: "Resultado muito grande, refine os filtros" });
  } catch (error) {
    if (error instanceof SyntaxError) return JSON.stringify({ error: "JSON inválido" });
    if (isDataError(error)) return JSON.stringify({ error: "Registro não encontrado ou inválido" });
    throw error;
  }
}
