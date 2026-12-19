import { describe, expect, it } from "vitest";
import { dueLabel, formatTime, msUntilNextMidnight, toDayKey, todayKey } from "@/app/_components/workspace/dates";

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
    expect(dueLabel(due, "2026-12-09")).toBe("Atrasada · 1 de dez.");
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
