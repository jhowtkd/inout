import {
  LATE_BANDS,
  OVERDUE_SLICES,
  TASK_STATUSES,
  isDayKey,
  type LateBand,
  type OverdueHolder,
  type OverdueSlice,
  type TaskCountGroup,
  type TaskListSlice,
  type TaskStatus,
} from "@/data/types";

/**
 * Filters of the work area live in the URL (?cliente=<slug>&status=<status>&frente=<id>&busca=<texto>), so a
 * filtered view can be reloaded and shared. Invalid values are dropped, never passed on to the data layer.
 */
export type WorkspaceView = "tasks" | "today" | "clients" | "client" | "topics" | "chase" | "alerts" | "director";

/** The screens, besides "Hoje", whose numbers open the overdue list; its back button leads to the one it came from. */
export type ListOrigin = Extract<WorkspaceView, "clients" | "client" | "topics" | "director">;

export interface WorkspaceFilter {
  clientSlug: string | null;
  status: TaskStatus | null;
  workstreamId: string | null;
  search: string;
  /** Code of the task open in the detail panel (?tarefa=IN-123); null when the panel is closed. */
  taskCode: string | null;
  /** The group of Tarefas that is open (?lista=atrasadas|a-vencer|sem-prazo|com-cliente); without it, the first with tasks. */
  group?: TaskCountGroup;
  /** Tarefas as the list by stage, with the completed ones (?grupo=etapa), instead of the groups. */
  byStage?: boolean;
  /** Only what is this late (?faixa=ate7|8a30|mais30|paradas). The list by stage and the plain ones do not have it. */
  late?: LateBand;
  /** The overdue list opened from "Hoje" (?atraso=todas|ate7|8a30|mais30); it replaces the task list. */
  overdue?: OverdueSlice;
  /** With `overdue`: only the clients "Hoje" adds up as "Outros N clientes" (?clientes=outros). */
  otherClients?: boolean;
  /** With `overdue`: only what waits on the agency, or on the client (?com=agencia|cliente). */
  holder?: OverdueHolder;
  /** With `overdue`: only the top-level task with this code and what is below it (?assunto=IN-123). */
  topicCode?: string;
  /** With `overdue`: the screen the list was opened from, when it is not "Hoje" (?de=clientes|cliente|diretoria). */
  origin?: ListOrigin;
  /** The list behind a number of "Hoje": a day (?dia=2026-12-18), or a group without the tasks "Hoje" shows (?exceto=IN-1,IN-2). */
  behind?: TaskListSlice;
}

/** Every filter off and no task open. */
export const EMPTY_WORKSPACE_FILTER: WorkspaceFilter = {
  clientSlug: null,
  status: null,
  workstreamId: null,
  search: "",
  taskCode: null,
};

export const FILTER_PARAMS = { client: "cliente", status: "status", workstream: "frente", search: "busca" } as const;
export const VIEW_PARAM = "visao";
export const TASK_PARAM = "tarefa";
export const GROUP_PARAM = "grupo";
export const OVERDUE_PARAM = "atraso";
export const OTHER_CLIENTS_PARAM = "clientes";
export const HOLDER_PARAM = "com";
export const ORIGIN_PARAM = "de";
export const TOPIC_PARAM = "assunto";

export const LATE_PARAM = "faixa";
export const GROUP_LIST_PARAM = "lista";
export const DAY_PARAM = "dia";
export const EXCEPT_PARAM = "exceto";

const GROUP_VALUES: Record<TaskCountGroup, string> = {
  overdue: "atrasadas",
  upcoming: "a-vencer",
  undated: "sem-prazo",
  with_client: "com-cliente",
};

const HOLDER_VALUES: Record<OverdueHolder, string> = { agency: "agencia", client: "cliente" };
const ORIGIN_VALUES: Record<ListOrigin, string> = { clients: "clientes", client: "cliente", topics: "assuntos", director: "diretoria" };

type SearchParams = Record<string, string | string[] | undefined>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const TASK_CODE = /^IN-\d{1,9}$/i;
/** "Hoje" leaves out the tasks it shows, never more than a few. */
const MAX_EXCEPT = 10;

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

/**
 * The one cleanup every search goes through before it is applied: trim, then cap at 200 characters
 * (and trim again, since the cap can land right after a space). The address parser, a filter click and
 * the debounced send all use it, so the text the screen records as submitted is exactly the text the
 * page will apply when the navigation lands.
 */
export function normalizeSearch(value: string): string {
  let cut = value.trim().slice(0, 200);
  // A cut that lands inside a surrogate pair leaves a lone high surrogate at the end; the URL would
  // replace it with U+FFFD, so the landed search would no longer match what was recorded as submitted.
  if (cut.length > 0) {
    const last = cut.charCodeAt(cut.length - 1);
    if (last >= 0xd800 && last <= 0xdbff) cut = cut.slice(0, -1);
  }
  return cut.trimEnd();
}

/** The page of a client has no value of its own: the client alone in the address is what names it. */
type NamedView = Exclude<WorkspaceView, "client">;

const VIEW_VALUES: Record<NamedView, string> = {
  today: "hoje",
  tasks: "tarefas",
  clients: "clientes",
  topics: "assuntos",
  chase: "cobranca",
  alerts: "alertas",
  director: "diretoria",
};

/** Parameters that only make sense on the task list: one of them, without `visao`, still opens the list. */
const LIST_PARAMS = [...Object.values(FILTER_PARAMS), GROUP_PARAM, OVERDUE_PARAM];

function asksForList(value: (name: string) => string | null | undefined): boolean {
  return LIST_PARAMS.some((name) => Boolean(value(name)?.trim()));
}

/**
 * The screen an address opens: the one in `visao`; without it, the page of the client when that is all the address
 * names (#178), the task list when the address filters it (links shared before "/" opened "Hoje"), and "Hoje" otherwise.
 */
export function parseWorkspaceView(params: SearchParams): WorkspaceView {
  const asked = first(params[VIEW_PARAM])?.trim();
  const view = (Object.keys(VIEW_VALUES) as NamedView[]).find((key) => VIEW_VALUES[key] === asked);
  if ((view === "topics" || view === "chase") && !first(params[FILTER_PARAMS.client])?.trim()) return "clients";
  if (view) return view;
  const has = (name: string) => Boolean(first(params[name])?.trim());
  const narrowsList = [...LIST_PARAMS, GROUP_LIST_PARAM, DAY_PARAM, LATE_PARAM].some((name) => name !== FILTER_PARAMS.client && has(name));
  if (has(FILTER_PARAMS.client) && !narrowsList) return "client";
  return asksForList((name) => first(params[name])) ? "tasks" : "today";
}

/** Whether the address asks for a plain list behind a number, which replaces the filtered task list. */
export function opensPlainList(filter: WorkspaceFilter): boolean {
  return Boolean(filter.overdue || filter.behind);
}

/** What a number of "Hoje" opens: a whole group is a tab of Tarefas; anything else, a plain list. */
export function listBehind(slice: TaskListSlice): Pick<WorkspaceFilter, "group" | "behind"> {
  return slice.group && !slice.except?.length ? { group: slice.group } : { behind: slice };
}

function parseListBehind(params: SearchParams): Pick<WorkspaceFilter, "group" | "behind"> {
  const asked = first(params[GROUP_LIST_PARAM])?.trim();
  const group = (Object.keys(GROUP_VALUES) as TaskCountGroup[]).find((key) => GROUP_VALUES[key] === asked);
  const day = first(params[DAY_PARAM])?.trim() ?? "";
  if (!group && !isDayKey(day)) return {};
  const codes = (first(params[EXCEPT_PARAM]) ?? "").split(",").map((code) => code.trim().toUpperCase());
  const except = [...new Set(codes)].filter((code) => TASK_CODE.test(code)).slice(0, MAX_EXCEPT);
  return listBehind({ ...(group ? { group } : { day }), ...(except.length > 0 ? { except } : {}) });
}

export function parseWorkspaceFilter(params: SearchParams): WorkspaceFilter {
  const clientSlug = first(params[FILTER_PARAMS.client])?.trim();
  const status = first(params[FILTER_PARAMS.status]);
  const workstreamId = first(params[FILTER_PARAMS.workstream]);
  const search = normalizeSearch(first(params[FILTER_PARAMS.search]) ?? "");
  const taskCode = first(params[TASK_PARAM])?.trim();
  const byStage = first(params[GROUP_PARAM])?.trim() === "etapa";
  const overdue = OVERDUE_SLICES.find((slice) => slice === first(params[OVERDUE_PARAM])?.trim());
  const otherClients = !clientSlug && first(params[OTHER_CLIENTS_PARAM])?.trim() === "outros";
  const askedHolder = first(params[HOLDER_PARAM])?.trim();
  const holder = (Object.keys(HOLDER_VALUES) as OverdueHolder[]).find((key) => HOLDER_VALUES[key] === askedHolder);
  const askedOrigin = first(params[ORIGIN_PARAM])?.trim();
  const slug = clientSlug && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(clientSlug) ? clientSlug : null;
  const origin = (Object.keys(ORIGIN_VALUES) as ListOrigin[]).find(
    (key) => ORIGIN_VALUES[key] === askedOrigin && ((key !== "client" && key !== "topics") || slug),
  );
  const topicCode = first(params[TOPIC_PARAM])?.trim() ?? "";
  const behind = overdue ? {} : parseListBehind(params);
  const isGrouped = !byStage && status !== "done" && !overdue && !behind.behind;
  const late = isGrouped ? LATE_BANDS.find((band) => band === first(params[LATE_PARAM])?.trim()) : undefined;
  return {
    clientSlug: slug,
    status: (TASK_STATUSES as readonly string[]).includes(status ?? "") ? (status as TaskStatus) : null,
    workstreamId: workstreamId && UUID.test(workstreamId) ? workstreamId.toLowerCase() : null,
    search,
    taskCode: taskCode && TASK_CODE.test(taskCode) ? taskCode.toUpperCase() : null,
    ...(byStage ? { byStage: true } : {}),
    ...(late ? { late } : {}),
    ...(overdue
      ? {
          overdue,
          ...(otherClients ? { otherClients: true } : {}),
          ...(holder ? { holder } : {}),
          ...(TASK_CODE.test(topicCode) ? { topicCode: topicCode.toUpperCase() } : {}),
          ...(origin ? { origin } : {}),
        }
      : {}),
    ...behind,
  };
}

/** Query string for a filter; empty values are left out. */
export function workspaceFilterQuery(filter: WorkspaceFilter): string {
  const query = new URLSearchParams();
  if (filter.clientSlug) query.set(FILTER_PARAMS.client, filter.clientSlug);
  if (filter.status) query.set(FILTER_PARAMS.status, filter.status);
  if (filter.workstreamId) query.set(FILTER_PARAMS.workstream, filter.workstreamId);
  if (filter.search) query.set(FILTER_PARAMS.search, filter.search);
  if (filter.byStage) query.set(GROUP_PARAM, "etapa");
  if (filter.group) query.set(GROUP_LIST_PARAM, GROUP_VALUES[filter.group]);
  if (filter.late) query.set(LATE_PARAM, filter.late);
  if (filter.overdue) {
    query.set(OVERDUE_PARAM, filter.overdue);
    if (filter.otherClients) query.set(OTHER_CLIENTS_PARAM, "outros");
    if (filter.holder) query.set(HOLDER_PARAM, HOLDER_VALUES[filter.holder]);
    if (filter.topicCode) query.set(TOPIC_PARAM, filter.topicCode);
    if (filter.origin) query.set(ORIGIN_PARAM, ORIGIN_VALUES[filter.origin]);
  }
  if (filter.behind) {
    const { group, day, except } = filter.behind;
    if (group) query.set(GROUP_LIST_PARAM, GROUP_VALUES[group]);
    else if (day) query.set(DAY_PARAM, day);
    if (except?.length) query.set(EXCEPT_PARAM, except.join(","));
  }
  if (filter.taskCode) query.set(TASK_PARAM, filter.taskCode);
  const text = query.toString();
  return text ? `?${text}` : "";
}

/**
 * The address of a screen with a filter. The list leaves `visao` out when a filter already asks for it, except when
 * all there is is the client: that address is the page of the client, which takes no filter (#178).
 */
export function workspaceAddress(filter: WorkspaceFilter, view: WorkspaceView): string {
  if (view === "client") {
    const { clientSlug, taskCode } = filter;
    if (clientSlug) return `/${workspaceFilterQuery({ ...EMPTY_WORKSPACE_FILTER, clientSlug, taskCode })}`;
    return workspaceAddress(filter, "clients");
  }
  const query = new URLSearchParams(workspaceFilterQuery(filter));
  const isListAsked = asksForList((name) => (name === FILTER_PARAMS.client ? null : query.get(name)));
  if (view !== "tasks" || !isListAsked) query.set(VIEW_PARAM, VIEW_VALUES[view]);
  return `/?${query}`;
}
