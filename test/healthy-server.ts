import { vi } from "vitest";

/** Only the filter probe succeeds. All other requests still go through the network guard. */
export function healthyServer() {
  const original = fetch;
  const mock = vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) =>
    url === "/api/health" ? Response.json({ status: "ok" }) : original(url, init),
  );
  return () => { mock.mockRestore(); };
}
