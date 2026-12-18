import { describe, expect, it } from "vitest";
import { dueGroupForTask } from "@/app/_components/workspace/dates";
import { DUE_GROUP_DOT_VARIANT, DUE_GROUP_LABELS, DUE_GROUP_ORDER } from "@/app/_components/workspace/labels";
import { TASK_DUE_GROUPS, type TaskDueGroup, type TaskStatus } from "@/data/types";

function task(overrides: {
  dueAt: Date | null;
  status?: TaskStatus;
  derivedStatus?: TaskStatus | null;
}) {
  return {
    dueAt: overrides.dueAt,
    status: overrides.status ?? "todo",
    derivedStatus: overrides.derivedStatus ?? null,
  };
}

describe("dueGroupForTask", () => {
  // Fixed Friday 2026-12-18: the week ends Sunday 2026-12-20.
  const FRIDAY = "2026-12-18";

  it("splits open tasks into late, today, this week (through Sunday), later and no due date", () => {
    expect(dueGroupForTask(task({ dueAt: new Date("2026-12-17T15:00:00Z") }), FRIDAY)).toBe("late");
    expect(dueGroupForTask(task({ dueAt: new Date("2026-12-18T15:00:00Z") }), FRIDAY)).toBe("today");
    expect(dueGroupForTask(task({ dueAt: new Date("2026-12-19T15:00:00Z") }), FRIDAY)).toBe("week");
    expect(dueGroupForTask(task({ dueAt: new Date("2026-12-20T15:00:00Z") }), FRIDAY)).toBe("week");
    expect(dueGroupForTask(task({ dueAt: new Date("2026-12-21T15:00:00Z") }), FRIDAY)).toBe("later");
    expect(dueGroupForTask(task({ dueAt: null }), FRIDAY)).toBe("no_due");
  });

  it("uses the São Paulo calendar day of the instant, including late evening", () => {
    // 2026-12-19 01:00 UTC is still 2026-12-18 22:00 in São Paulo: due today, not late.
    expect(dueGroupForTask(task({ dueAt: new Date("2026-12-19T01:00:00Z") }), FRIDAY)).toBe("today");
    // 2026-12-18 02:30 UTC is 2026-12-17 23:30 in São Paulo: due yesterday, late.
    expect(dueGroupForTask(task({ dueAt: new Date("2026-12-18T02:30:00Z") }), FRIDAY)).toBe("late");
  });

  it("puts completed tasks in done, using the derived status of umbrellas", () => {
    expect(dueGroupForTask(task({ dueAt: new Date("2026-12-17T15:00:00Z"), status: "done" }), FRIDAY)).toBe("done");
    expect(
      dueGroupForTask(
        task({ dueAt: new Date("2026-12-18T15:00:00Z"), status: "done", derivedStatus: "todo" }),
        FRIDAY,
      ),
    ).toBe("today");
    expect(
      dueGroupForTask(
        task({ dueAt: new Date("2026-12-21T15:00:00Z"), status: "todo", derivedStatus: "done" }),
        FRIDAY,
      ),
    ).toBe("done");
  });

  it("on a Sunday, today is today and the next day is later; crosses month and year boundaries", () => {
    const SUNDAY = "2026-12-20";
    expect(dueGroupForTask(task({ dueAt: new Date("2026-12-20T15:00:00Z") }), SUNDAY)).toBe("today");
    expect(dueGroupForTask(task({ dueAt: new Date("2026-12-19T15:00:00Z") }), SUNDAY)).toBe("late");
    expect(dueGroupForTask(task({ dueAt: new Date("2026-12-21T15:00:00Z") }), SUNDAY)).toBe("later");

    // Thursday 2026-12-31: the week ends Sunday 2027-01-03.
    const YEAR_END = "2026-12-31";
    expect(dueGroupForTask(task({ dueAt: new Date("2027-01-03T15:00:00Z") }), YEAR_END)).toBe("week");
    expect(dueGroupForTask(task({ dueAt: new Date("2027-01-04T15:00:00Z") }), YEAR_END)).toBe("later");
  });

  it("keeps the labels, order and dot variants of every due bucket", () => {
    const expectedOrder: TaskDueGroup[] = ["late", "today", "week", "later", "no_due", "done"];
    expect(DUE_GROUP_ORDER).toEqual(expectedOrder);
    expect(TASK_DUE_GROUPS).toEqual(expectedOrder);
    expect(DUE_GROUP_LABELS).toEqual({
      late: "Atrasadas",
      today: "Hoje",
      week: "Esta semana",
      later: "Depois",
      no_due: "Sem prazo",
      done: "Concluídas",
    });
    expect(DUE_GROUP_DOT_VARIANT.late).toBe("error");
    expect(DUE_GROUP_DOT_VARIANT.done).toBe("success");
  });
});
