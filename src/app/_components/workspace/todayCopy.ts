// Interface wording (pt-BR) of "Hoje" and of the lists its numbers open. Presentation only: every number comes from
// getTodayAgenda.
import { addDaysKey, isBusinessDay } from "@/agent/calendar";
import {
  FULL_DAY_DEADLINES,
  UNDERWAY_STATUSES,
  isWithClient,
  type PriorityReason,
  type PriorityTaskItem,
  type TaskCountGroup,
  type TaskLine,
  type TaskListSlice,
  type TodayAgenda,
} from "@/data/types";
import { formatDayKeyPlain, formatDayKeyShort, toDayKey, weekdayOf } from "./dates";
import { formatCount, plural } from "./labels";

export type DayKind = "empty" | "some" | "full";

const NUMBER_WORDS = ["Nenhum", "Um", "Dois", "Três"];

export function deadlinesToday({ week, today }: TodayAgenda): number {
  return week.find(({ day }) => day === today)?.count ?? 0;
}

export function dayKind(agenda: TodayAgenda): DayKind {
  const count = deadlinesToday(agenda);
  return count === 0 ? "empty" : count < FULL_DAY_DEADLINES ? "some" : "full";
}

/** On a full day, the next business day of the week without a deadline. */
export function nextFreeDay(agenda: TodayAgenda): string | null {
  if (dayKind(agenda) !== "full") return null;
  return agenda.week.find(({ day, count }) => day > agenda.today && count === 0 && isBusinessDay(day))?.day ?? null;
}

/** "amanhã", "na quinta" or, from a week on, "em 4 jan". */
export function whenIs(day: string, today: string): string {
  if (day === addDaysKey(today, 1)) return "amanhã";
  if (day > addDaysKey(today, 6)) return `em ${formatDayKeyPlain(day, today)}`;
  const weekday = weekdayOf(day);
  return `${weekday === "sábado" || weekday === "domingo" ? "no" : "na"} ${weekday}`;
}

export function dayTitle(agenda: TodayAgenda): string {
  const count = deadlinesToday(agenda);
  const kind = dayKind(agenda);
  if (kind === "empty") return "Nada vence hoje";
  if (kind === "full") return "Hoje está cheio";
  return `${NUMBER_WORDS[count]} ${count === 1 ? "prazo" : "prazos"} hoje`;
}

/** The line under the title: the next deadline or, on a full day, the next breather. */
export function daySubtitle(agenda: TodayAgenda): string {
  const { next, today, total, isAgencyWide } = agenda;
  if (total === 0) return `Nenhuma tarefa aberta ${isAgencyWide ? "na agência" : "está com você"}.`;
  if (dayKind(agenda) === "full") {
    const deadlines = `São ${formatCount(deadlinesToday(agenda))} prazos`;
    const free = nextFreeDay(agenda);
    if (free) return `${deadlines}, e ${free === addDaysKey(today, 1) ? "amanhã" : weekdayOf(free)} está livre.`;
    // From Friday on the week has no business day left to look forward to.
    return isBusinessDay(addDaysKey(today, 1)) && weekdayOf(today) !== "domingo"
      ? `${deadlines}, e nenhum outro dia útil desta semana está livre.`
      : `${deadlines}.`;
  }
  if (!next) return deadlinesToday(agenda) > 0 ? "Depois de hoje, nenhum outro prazo marcado." : "Nenhum outro prazo marcado.";
  // In parentheses: the name of a client does not say if it takes "do" or "da".
  const task = `${next.title} (${next.clientName})`;
  const opening = deadlinesToday(agenda) > 0 ? "Depois de hoje, o próximo é" : "O próximo prazo é";
  return `${opening} ${whenIs(next.day, today)}: ${task}.`;
}

export function startTitle(agenda: TodayAgenda): string {
  const kind = dayKind(agenda);
  if (kind === "full") return "Comece por estas três";
  if (kind === "some" || agenda.tasks.length === 0) return "Comece por aqui";
  return agenda.tasks.length === 1 ? "Bom momento para retomar esta" : "Bom momento para retomar uma destas";
}

export function startAction({ task }: PriorityTaskItem): string {
  return UNDERWAY_STATUSES.includes(task.status) ? "Continuar" : "Começar";
}

/** "era para 9 mar": late is a date in neutral words, never an error. */
export function dueWords(dueAt: Date | null, today: string): string {
  if (!dueAt) return "sem prazo";
  const day = toDayKey(new Date(dueAt));
  if (day === today) return "vence hoje";
  return `${day < today ? "era para" : "para"} ${formatDayKeyPlain(day, today)}`;
}

/** Where a subtask sits: the task right above it and, when that one is a subtask too, the top-level one. */
export function subtaskOf({ parentTitle, rootTitle }: Pick<TaskLine, "parentTitle" | "rootTitle">): string | null {
  return parentTitle && `subtarefa de ${parentTitle}${rootTitle ? `, em ${rootTitle}` : ""}`;
}

const REASON_LABELS: Record<Exclude<PriorityReason, "overdue" | "due_today">, string> = {
  urgent: "Urgente",
  high: "Prioridade alta",
  client_critical_alert: "Cliente com alerta crítico",
  client_warning_alert: "Cliente com alerta de atenção",
  from_agent: "Criada pelo agente",
  awaiting_client: "Aguardando o cliente",
};

/** Whose task it is and why it is here, or only the first reason. The deadline has a place of its own in the row. */
export function startContext(item: PriorityTaskItem, onlyFirstReason = false): string {
  const reasons = item.reasons.filter((reason) => reason !== "overdue" && reason !== "due_today");
  return [
    item.task.clientName,
    item.task.rootTitle ? `em ${item.task.rootTitle}` : null,
    ...reasons.slice(0, onlyFirstReason ? 1 : undefined).map((reason) => REASON_LABELS[reason]),
  ]
    .filter(Boolean)
    .join(" · ");
}

/** The line of what is left: each number with the list it opens. */
export function leftovers(agenda: TodayAgenda): { label: string; slice: TaskListSlice }[] {
  const { rest, tasks, today } = agenda;
  const kind = dayKind(agenda);
  const groupOf = ({ dueAt, status }: PriorityTaskItem["task"]): TaskCountGroup =>
    isWithClient(status) ? "with_client" : dueAt === null ? "undated" : toDayKey(dueAt) < today ? "overdue" : "upcoming";
  // Only what the number itself left out: a task of another group may move into this one while the address lives on.
  const without = (isCounted: (task: PriorityTaskItem["task"]) => boolean) => {
    const codes = tasks.filter(({ task }) => isCounted(task)).map(({ task }) => task.code);
    return codes.length > 0 ? { except: codes } : {};
  };
  const wholeOrRest = (group: TaskCountGroup): TaskListSlice => ({ group, ...without((task) => groupOf(task) === group) });
  const dueToday = {
    count: rest.today,
    label: rest.today < deadlinesToday(agenda) ? `Mais ${formatCount(rest.today)} para hoje` : `${formatCount(rest.today)} para hoje`,
    slice: { day: today, ...without((task) => groupOf(task) === "upcoming" && toDayKey(task.dueAt!) === today) },
  };
  if (kind === "full") return rest.today > 0 ? [dueToday] : [];
  const late = tasks.some(({ task }) => groupOf(task) === "overdue") ? ["outra atrasada", "outras atrasadas"] : ["atrasada", "atrasadas"];
  return [
    dueToday,
    { count: rest.overdue, label: plural(rest.overdue, late[0], late[1]), slice: wholeOrRest("overdue") },
    { count: rest.with_client, label: `${formatCount(rest.with_client)} com o cliente`, slice: wholeOrRest("with_client") },
    { count: rest.undated, label: `${formatCount(rest.undated)} sem prazo`, slice: wholeOrRest("undated") },
  ].filter(({ count }) => count > 0);
}

export const GROUP_TITLES: Record<TaskCountGroup, string> = {
  overdue: "Atrasadas",
  upcoming: "A vencer",
  undated: "Sem prazo",
  with_client: "Com o cliente",
};

/** With the agency, never started and late by more than STALLED_AFTER_DAYS. */
export const STALLED_TITLE = "Paradas há muito tempo";

/** Title of the list behind a number of "Hoje". */
export function sliceTitle({ group, day }: TaskListSlice, today: string): string {
  if (group) return GROUP_TITLES[group];
  if (day === today) return "Prazos de hoje";
  return `Prazos de ${weekdayOf(day!)}, ${formatDayKeyShort(day!)}`;
}

export function sliceSubtitle(total: number, { group, except = [] }: TaskListSlice, isAgencyWide: boolean): string {
  return [
    plural(total, "tarefa", "tarefas"),
    group === "with_client" ? null : "com a agência",
    except.length === 0 ? null : except.length === 1 ? "sem a que Hoje já mostra" : `sem as ${except.length} que Hoje já mostra`,
    `${isAgencyWide ? "na agência toda" : "atribuídas a você"}, contando subtarefas`,
  ]
    .filter(Boolean)
    .join(" · ");
}
