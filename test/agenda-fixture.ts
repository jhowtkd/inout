import { addDaysKey } from "@/agent/calendar";
import type { PriorityTaskItem, TodayAgenda } from "@/data";

/** The day of somebody with five late tasks and nothing due this week; `week` follows `today`. */
export function agendaOf(values: Partial<TodayAgenda> & { today: string }): TodayAgenda {
  const monday = addDaysKey(values.today, -((new Date(`${values.today}T12:00:00Z`).getUTCDay() + 6) % 7));
  return {
    isAgencyWide: true,
    week: Array.from({ length: 7 }, (_, index) => ({ day: addDaysKey(monday, index), count: 0 })),
    next: null,
    tasks: [],
    rest: { overdue: 5, upcoming: 0, undated: 0, with_client: 0, today: 0 },
    total: 5,
    ...values,
  };
}

export function lateTask(code: string, title: string, dueAt: string): PriorityTaskItem {
  return {
    kind: "task",
    score: 4,
    reasons: ["overdue"],
    task: {
      id: code,
      code,
      title,
      status: "todo",
      priority: "normal",
      dueAt: new Date(dueAt),
      clientName: "Loja",
      clientSlug: "loja",
      rootCode: null,
      rootTitle: null,
    },
  };
}
