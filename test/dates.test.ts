import { describe, expect, it } from "vitest";
import {
  dueLabel,
  formatDay,
  formatTime,
  msUntilNextMidnight,
  parseDayKey,
  toDayKey,
  todayKey,
} from "@/app/_components/workspace/dates";

const HOUR_MS = 60 * 60 * 1000;

describe("msUntilNextMidnight", () => {
  it("counts down to midnight in São Paulo time, not UTC", () => {
    // 06:00 in São Paulo (UTC-3): 18h left, while UTC midnight is 15h away
    expect(msUntilNextMidnight(new Date("2027-01-15T09:00:00.000Z"))).toBe(18 * HOUR_MS);
  });

  it("counts the milliseconds of the current second", () => {
    // 12:00:00.250 in São Paulo
    expect(msUntilNextMidnight(new Date("2027-01-15T15:00:00.250Z"))).toBe(12 * HOUR_MS - 250);
  });

  it("is half a second just before midnight", () => {
    // 23:59:59.500 in São Paulo
    expect(msUntilNextMidnight(new Date("2027-01-16T02:59:59.500Z"))).toBe(500);
  });

  it("is a full day at the midnight instant itself", () => {
    // 00:00:00.000 in São Paulo
    expect(msUntilNextMidnight(new Date("2027-01-15T03:00:00.000Z"))).toBe(24 * HOUR_MS);
  });
});

describe("toDayKey", () => {
  it("pads the year to four digits, so a deadline in 0099 still reads as overdue", () => {
    const due = new Date("0099-12-01T12:00:00.000Z");
    expect(toDayKey(due)).toBe("0099-12-01");
    // As text, "0099-12-01" sorts before today, so the row keeps saying the deadline passed.
    expect(dueLabel(due, "2026-12-09")).toBe("Atrasada · 1 de dez. de 99");
    expect(dueLabel(due, "0099-12-01")).toBe("Hoje");
  });

  it("suppresses overdue, today and tomorrow tags when the task is done", () => {
    expect(dueLabel(new Date("2026-12-01T12:00:00.000Z"), "2026-12-09", { isDone: true })).toBe("1 de dez.");
    expect(dueLabel(new Date("2026-12-09T12:00:00.000Z"), "2026-12-09", { isDone: true })).toBe("9 de dez.");
    expect(dueLabel(new Date("2026-12-10T12:00:00.000Z"), "2026-12-09", { isDone: true })).toBe("10 de dez.");
    expect(dueLabel(new Date("2026-12-20T12:00:00.000Z"), "2026-12-09", { isDone: true })).toBe("20 de dez.");
    expect(dueLabel(null, "2026-12-09", { isDone: true })).toBe("Sem prazo");
  });

  it("keeps modern years unchanged", () => {
    expect(toDayKey(new Date("2027-01-15T15:00:00.000Z"))).toBe("2027-01-15");
  });
});

describe("parseDayKey", () => {
  it.each([
    ["12/01/2027", "2027-01-12"],
    ["5/1/27", "2027-01-05"],
    ["24/12", "2026-12-24"],
    ["24.12.2026", "2026-12-24"],
    [" 24-12-2026 ", "2026-12-24"],
    ["24 12 2026", "2026-12-24"],
    ["2027-02-28", "2027-02-28"],
    ["2027/2/5", "2027-02-05"],
    ["29/02/2028", "2028-02-29"],
    ["20 de fev", "2026-02-20"],
    ["5 de jan. de 2027", "2027-01-05"],
    ["5 março 2027", "2027-03-05"],
    ["5 DE MAIO DE 2027", "2027-05-05"],
    ["5 de marc\u0327o de 2027", "2027-03-05"],
    ["2027 / 05 / 05", "2027-05-05"],
    ["2027 05 05", "2027-05-05"],
    ["may 5 2027", "2027-05-05"],
    ["May 5, 2027", "2027-05-05"],
    ["5mai2027", "2027-05-05"],
    ["5 de maio, 2027", "2027-05-05"],
    ["31/12/99", "1999-12-31"],
    ["31/12/46", "1946-12-31"],
    ["31/12/45", "2045-12-31"],
    ["01/12/0099", "0099-12-01"],
    ["20/12/0026", "0026-12-20"],
    ["29/02/0000", "0000-02-29"],
    [`5${" ".repeat(5000)}de   maio   de  2027`, "2027-05-05"],
  ])("%s is %s", (text, day) => expect(parseDayKey(text, "2026-12-20")).toBe(day));

  it.each([
    "31/02/2027",
    "29/02/2027",
    "05/13/2027",
    "2027/02/31",
    "20/12/",
    "20/12/202",
    "20/13/2027x",
    "20 de xyz",
    "2027 feb 31",
    "20/12/2027 10:00",
    "5",
    "2027",
    "mai/27",
    "abc",
    "",
  ])("%s is not a day", (text) => expect(parseDayKey(text, "2026-12-20")).toBeNull());
});

describe("formatDay", () => {
  const day = (key: string) => new Date(`${key}T12:00:00.000Z`);

  it("shows the year only when it is not the current one", () => {
    expect(formatDay(day("2026-12-31"), "2026-12-20")).toBe("31 de dez.");
    expect(formatDay(day("2026-01-21"), "2026-12-20")).toBe("21 de jan.");
    expect(formatDay(day("2027-01-05"), "2026-12-20")).toBe("5 de jan. de 2027");
    expect(formatDay(day("2026-12-31"), "2027-01-01")).toBe("31 de dez. de 2026");
  });

  it("takes the year from the São Paulo day, not from UTC", () => {
    expect(formatDay(new Date("2027-01-01T02:59:59.000Z"), "2026-12-31")).toBe("31 de dez.");
  });

  it("tells the two Januaries of a task list apart", () => {
    expect(dueLabel(day("2026-01-21"), "2026-12-20")).toBe("Atrasada · 21 de jan.");
    expect(dueLabel(day("2027-01-21"), "2026-12-20")).toBe("21 de jan. de 2027");
    expect(dueLabel(day("2026-12-21"), "2027-01-05")).toBe("Atrasada · 21 de dez. de 2026");
    expect(dueLabel(day("2025-12-21"), "2026-12-20", { isDone: true })).toBe("21 de dez. de 2025");
  });
});

describe("todayKey", () => {
  it("changes day at São Paulo midnight", () => {
    expect(todayKey(new Date("2027-01-16T02:59:59.999Z"))).toBe("2027-01-15");
    expect(todayKey(new Date("2027-01-16T03:00:00.000Z"))).toBe("2027-01-16");
  });
});

describe("formatTime", () => {
  it("formats the hour in São Paulo time with two digits", () => {
    expect(formatTime(new Date("2026-12-18T11:31:00.000Z"))).toBe("08:31");
    expect(formatTime(new Date("2026-12-18T03:05:00.000Z"))).toBe("00:05");
    expect(formatTime(new Date("2026-12-18T14:59:00.000Z"))).toBe("11:59");
  });
});
