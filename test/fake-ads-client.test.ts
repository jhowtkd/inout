import { describe, expect, it } from "vitest";
import { FakeAdsClient } from "@/ads";

describe("FakeAdsClient", () => {
  it("returns the same rows for the same account and days", async () => {
    const fake = new FakeAdsClient();
    const first = await fake.fetchDailyInsights("100000000000001", "2026-12-01", "2026-12-10");
    const second = await fake.fetchDailyInsights("100000000000001", "2026-12-01", "2026-12-10");
    expect(first).toEqual(second);
    expect(first.map((row) => row.day)).toEqual([
      "2026-12-01",
      "2026-12-02",
      "2026-12-03",
      "2026-12-04",
      "2026-12-05",
      "2026-12-06",
      "2026-12-07",
      "2026-12-08",
      "2026-12-09",
      "2026-12-10",
    ]);
    for (const row of first) {
      expect(row.spendCents).toBeGreaterThan(0);
      expect(row.impressions).toBeGreaterThan(0);
      expect(row.clicks).toBeGreaterThan(0);
    }
  });

  it("returns no rows when the range is empty or backwards", async () => {
    const fake = new FakeAdsClient();
    expect(await fake.fetchDailyInsights("100000000000001", "2026-12-10", "2026-12-01")).toEqual([]);
    expect(await fake.fetchDailyInsights("100000000000001", "lixo", "2026-12-01")).toEqual([]);
  });

  it("returns a stable balance per account", async () => {
    const fake = new FakeAdsClient();
    const first = await fake.fetchBalance("100000000000001");
    expect(first).toEqual(await fake.fetchBalance("100000000000001"));
    expect(first!.balanceCents).toBeGreaterThan(0);
  });
});

describe("FakeAdsClient and the data pipeline", () => {
  it("has no source to read and ignores the source slug, so a round without a pipeline treats its data as current", async () => {
    const fake = new FakeAdsClient();
    expect((fake as { fetchSource?: unknown }).fetchSource).toBeUndefined();
    expect(await fake.fetchCurrency()).toEqual({ code: "BRL", assumed: false });
    expect(await fake.fetchDailyInsights("100000000000001", "2026-12-08", "2026-12-08")).toHaveLength(1);
  });

  it("reports BRL accounts", async () => {
    expect(await new FakeAdsClient().fetchCurrency()).toEqual({ code: "BRL", assumed: false });
  });
});
