import { describe, expect, it } from "vitest";
import type { SourceSnapshot } from "@/ads";
import { decideFreshness, staleFromPending } from "@/agent/freshness";
import { formatSyncStamp } from "@/agent/format";

// Every source here is made up. The reference "now" is Friday 11 Dec 2026, 08:30 in São Paulo (UTC-3).
const NOW = new Date("2026-12-11T08:30:00-03:00");

function source(overrides: {
  status?: string;
  active?: boolean;
  run?: Partial<{ status: string; startedAt: string | null; endedAt: string | null }> | null;
}): SourceSnapshot {
  const run = overrides.run === null ? null : { status: "success", startedAt: "2026-12-11T06:00:02-03:00", endedAt: "2026-12-11T06:05:28-03:00", ...overrides.run };
  return {
    status: overrides.status ?? "idle",
    active: overrides.active ?? true,
    lastRun: run && {
      status: run.status!,
      startedAt: run.startedAt ? new Date(run.startedAt) : null,
      endedAt: run.endedAt ? new Date(run.endedAt) : null,
    },
  };
}

describe("decideFreshness", () => {
  it("is fresh when the last sync succeeded today, and says when it ended", () => {
    const decision = decideFreshness(source({}), NOW);
    expect(decision).toEqual({ state: "fresh", syncedAt: new Date("2026-12-11T06:05:28-03:00"), partial: false });
    if (decision.state === "fresh") expect(formatSyncStamp(decision.syncedAt)).toBe("11/12 às 06:05");
  });

  it("is stale when the last good sync ended yesterday, with the hour of that sync", () => {
    const decision = decideFreshness(
      source({ run: { startedAt: "2026-12-10T06:00:00-03:00", endedAt: "2026-12-10T06:04:51-03:00" } }),
      NOW,
    );
    expect(decision).toEqual({ state: "stale", reason: "before_today", at: new Date("2026-12-10T06:04:51-03:00") });
    if (decision.state === "stale" && decision.at) expect(formatSyncStamp(decision.at)).toBe("10/12 às 06:04");
  });

  it("fails when the last run failed, even a recent one", () => {
    expect(decideFreshness(source({ run: { status: "failed" } }), NOW)).toEqual({
      state: "failed",
      reason: "run_failed",
      at: new Date("2026-12-11T06:05:28-03:00"),
    });
    expect(decideFreshness(source({ run: { status: "failed", endedAt: "2026-12-08T06:00:00-03:00" } }), NOW)).toMatchObject({
      state: "failed",
      reason: "run_failed",
    });
  });

  it("fails when the source is inactive, or switched off, whatever its last run says", () => {
    expect(decideFreshness(source({ status: "inactive" }), NOW)).toMatchObject({ state: "failed", reason: "inactive" });
    expect(decideFreshness(source({ active: false }), NOW)).toMatchObject({ state: "failed", reason: "inactive" });
    // A sync that succeeded today does not rescue a source that is off.
    expect(decideFreshness(source({ active: false, run: { status: "success" } }), NOW)).toMatchObject({ state: "failed" });
    expect(decideFreshness(source({ status: "INACTIVE" }), NOW)).toMatchObject({ state: "failed", reason: "inactive" });
    // Off and never run: still a failure, with no instant to name.
    expect(decideFreshness(source({ active: false, run: null }), NOW)).toEqual({ state: "failed", reason: "inactive", at: null });
  });

  it("waits while the sync is running or queued (the round retries once)", () => {
    expect(decideFreshness(source({ run: { status: "running", endedAt: null } }), NOW)).toEqual({
      state: "pending",
      startedAt: new Date("2026-12-11T06:00:02-03:00"),
    });
    expect(decideFreshness(source({ run: { status: "queued", startedAt: null, endedAt: null } }), NOW)).toEqual({
      state: "pending",
      startedAt: null,
    });
    // The source reporting itself as running counts too, even with a sync of yesterday as its last run.
    expect(
      decideFreshness(source({ status: "running", run: { endedAt: "2026-12-10T06:05:00-03:00" } }), NOW),
    ).toMatchObject({ state: "pending" });
    expect(decideFreshness(source({ run: { status: "Running", endedAt: null } }), NOW)).toMatchObject({ state: "pending" });
  });

  it("treats a partial success as a success, flagged for the note in the alert", () => {
    expect(decideFreshness(source({ run: { status: "partial_success" } }), NOW)).toEqual({
      state: "fresh",
      syncedAt: new Date("2026-12-11T06:05:28-03:00"),
      partial: true,
    });
    // And as stale, like any success, when it ended before today.
    expect(
      decideFreshness(source({ run: { status: "partial_success", endedAt: "2026-12-10T06:05:00-03:00" } }), NOW),
    ).toMatchObject({ state: "stale", reason: "before_today" });
  });

  it("is stale for a source that never ran, was canceled or ended in an unknown state", () => {
    expect(decideFreshness(source({ run: null }), NOW)).toEqual({ state: "stale", reason: "never_synced", at: null });
    expect(decideFreshness(source({ run: { status: "canceled" } }), NOW)).toMatchObject({ state: "stale", reason: "not_completed" });
    expect(decideFreshness(source({ run: { status: "alguma_coisa_nova" } }), NOW)).toMatchObject({
      state: "stale",
      reason: "not_completed",
    });
  });

  it("does not take a success without an end time as proof of today", () => {
    expect(decideFreshness(source({ run: { status: "success", endedAt: null } }), NOW)).toEqual({
      state: "stale",
      reason: "not_completed",
      at: new Date("2026-12-11T06:00:02-03:00"),
    });
  });

  describe("day change in America/Sao_Paulo", () => {
    // 23:00 on 10 Dec in São Paulo is already 02:00 on 11 Dec in UTC: the zone, not UTC, names the day.
    const lateRun = { startedAt: "2026-12-10T22:55:00-03:00", endedAt: "2026-12-10T23:00:00-03:00" };

    it("counts a sync that ended at 23:00 as the same day until midnight in São Paulo", () => {
      const justBeforeMidnight = new Date("2026-12-11T02:59:59.000Z"); // 10 Dec 23:59:59 in São Paulo
      expect(decideFreshness(source({ run: lateRun }), justBeforeMidnight)).toMatchObject({ state: "fresh" });
    });

    it("turns the same sync into yesterday's data at midnight in São Paulo", () => {
      const midnight = new Date("2026-12-11T03:00:00.000Z"); // 11 Dec 00:00:00 in São Paulo
      expect(decideFreshness(source({ run: lateRun }), midnight)).toMatchObject({ state: "stale", reason: "before_today" });
      expect(decideFreshness(source({ run: lateRun }), new Date("2026-12-11T03:00:01.000Z"))).toMatchObject({ state: "stale" });
    });

    it("counts a sync that ended exactly at 00:00 in São Paulo as the new day's", () => {
      const run = { startedAt: "2026-12-11T00:00:00-03:00", endedAt: "2026-12-11T00:00:00-03:00" };
      expect(decideFreshness(source({ run }), new Date("2026-12-11T03:00:00.000Z"))).toMatchObject({ state: "fresh" });
      // One millisecond earlier is still the day before.
      const earlier = { startedAt: "2026-12-10T23:50:00-03:00", endedAt: "2026-12-10T23:59:59.999-03:00" };
      expect(decideFreshness(source({ run: earlier }), new Date("2026-12-11T03:00:00.000Z"))).toMatchObject({
        state: "stale",
        reason: "before_today",
      });
    });

    it("does not let UTC midnight split a São Paulo evening", () => {
      // 22:30 on 11 Dec in São Paulo is 01:30 on 12 Dec in UTC; a sync from 06:00 that day is still today's.
      const evening = new Date("2026-12-12T01:30:00.000Z");
      expect(decideFreshness(source({}), evening)).toMatchObject({ state: "fresh" });
    });

    describe("a sync that ended on a day after the reference day", () => {
      // The round's reference time is fixed when it starts. Waiting for a sync that was still running can carry the
      // round past midnight: the sync then ends on the day after the one the round is judging.
      const lastMinute = new Date("2026-12-12T02:59:59.000Z"); // 11 Dec 23:59:59 in São Paulo
      const afterMidnight = { startedAt: "2026-12-11T23:58:00-03:00", endedAt: "2026-12-12T00:03:10-03:00" };

      it("is not today's: the account waits for a round whose reference day is the new one", () => {
        expect(decideFreshness(source({ run: afterMidnight }), lastMinute)).toEqual({
          state: "ahead",
          syncedAt: new Date("2026-12-12T00:03:10-03:00"),
        });
      });

      it("is today's, and fresh, once the reference day is that day", () => {
        const newDay = new Date("2026-12-12T03:00:00.000Z"); // 12 Dec 00:00:00 in São Paulo
        expect(decideFreshness(source({ run: afterMidnight }), newDay)).toEqual({
          state: "fresh",
          syncedAt: new Date("2026-12-12T00:03:10-03:00"),
          partial: false,
        });
        expect(decideFreshness(source({ run: afterMidnight }), new Date("2026-12-12T11:30:00.000Z"))).toMatchObject({ state: "fresh" });
      });

      it("counts the day in São Paulo, not in UTC, on both sides of the comparison", () => {
        // 00:30 UTC on the 12th is still the 11th at 21:30 in São Paulo: a sync that ended then is the same day...
        const sameDay = { startedAt: "2026-12-12T00:25:00Z", endedAt: "2026-12-12T00:30:00Z" };
        expect(decideFreshness(source({ run: sameDay }), lastMinute)).toMatchObject({ state: "fresh" });
        // ...and one that ended at 03:00:00 UTC is already the 12th.
        const nextDay = { startedAt: "2026-12-12T02:55:00Z", endedAt: "2026-12-12T03:00:00Z" };
        expect(decideFreshness(source({ run: nextDay }), lastMinute)).toMatchObject({ state: "ahead" });
        // Several days ahead is no more today's than one.
        const farAhead = { startedAt: "2026-12-14T06:00:00-03:00", endedAt: "2026-12-14T06:05:00-03:00" };
        expect(decideFreshness(source({ run: farAhead }), NOW)).toMatchObject({ state: "ahead" });
      });

      it("treats a partial success the same way, and leaves failure, inactivity and a running sync as they are", () => {
        expect(decideFreshness(source({ run: { ...afterMidnight, status: "partial_success" } }), lastMinute)).toMatchObject({ state: "ahead" });
        expect(decideFreshness(source({ run: { ...afterMidnight, status: "failed" } }), lastMinute)).toMatchObject({ state: "failed", reason: "run_failed" });
        expect(decideFreshness(source({ active: false, run: afterMidnight }), lastMinute)).toMatchObject({ state: "failed", reason: "inactive" });
        expect(decideFreshness(source({ run: { ...afterMidnight, status: "running", endedAt: null } }), lastMinute)).toMatchObject({ state: "pending" });
      });

      it("does not change what a sync of the same day, even one that ended after the round started, is", () => {
        // 08:34 on the reference day, five minutes after a round that started at 08:30: still today's.
        expect(decideFreshness(source({ run: { endedAt: "2026-12-11T08:34:00-03:00" } }), NOW)).toMatchObject({ state: "fresh" });
        expect(decideFreshness(source({ run: { endedAt: "2026-12-11T23:59:59.999-03:00" } }), NOW)).toMatchObject({ state: "fresh" });
        expect(decideFreshness(source({ run: { endedAt: "2026-12-12T00:00:00.000-03:00" } }), NOW)).toMatchObject({ state: "ahead" });
      });
    });

    it("reads the instant, whatever offset the platform wrote it in", () => {
      // 09:05 UTC is 06:05 in São Paulo: both spellings name the same instant.
      const utc = { startedAt: "2026-12-11T09:00:00Z", endedAt: "2026-12-11T09:05:28+00:00" };
      expect(decideFreshness(source({ run: utc }), NOW)).toMatchObject({ state: "fresh" });
      // 02:30 UTC on the 11th is 23:30 on the 10th in São Paulo: yesterday's data, though UTC says the 11th.
      const lateUtc = { startedAt: "2026-12-11T02:25:00Z", endedAt: "2026-12-11T02:30:00Z" };
      expect(decideFreshness(source({ run: lateUtc }), NOW)).toMatchObject({ state: "stale", reason: "before_today" });
    });
  });
});

describe("staleFromPending", () => {
  it("turns a sync still running after the retry into stale data, pointing to when it started", () => {
    const pending = decideFreshness(source({ run: { status: "running", endedAt: null } }), NOW);
    if (pending.state !== "pending") throw new Error("expected pending");
    expect(staleFromPending(pending)).toEqual({
      state: "stale",
      reason: "still_running",
      at: new Date("2026-12-11T06:00:02-03:00"),
    });
  });
});

describe("formatSyncStamp", () => {
  it("writes day/month and the hour in São Paulo, with midnight as 00", () => {
    expect(formatSyncStamp(new Date("2026-12-11T09:05:28Z"))).toBe("11/12 às 06:05");
    expect(formatSyncStamp(new Date("2026-12-11T03:00:00Z"))).toBe("11/12 às 00:00");
    expect(formatSyncStamp(new Date("2026-12-11T02:59:00Z"))).toBe("10/12 às 23:59");
    expect(formatSyncStamp(new Date("2027-01-01T02:30:00Z"))).toBe("31/12 às 23:30");
  });
});
