import { expect, it, vi } from "vitest";

vi.mock("@/worker/round", () => ({
  runConfiguredRound: async () => ({
    configured: true,
    result: { status: "ran", run: { id: "teste", status: "failed", accountsRead: 1, alertsOpened: 1 } },
  }),
}));

it("labels accounts as consulted even when no spend was read", async () => {
  const argv = process.argv;
  const log = vi.spyOn(console, "log").mockImplementation(() => {});
  try {
    process.argv = [...argv.slice(0, 2), "meta_ads"];
    await import("@/worker/run-agent-cli");
    expect(log).toHaveBeenCalledWith("rodada teste: failed (1 contas consultadas, 1 avisos abertos)");
  } finally {
    process.argv = argv;
    log.mockRestore();
  }
});
