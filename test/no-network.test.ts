import { describe, expect, it } from "vitest";
import { NektAdsClient } from "@/ads";

describe("the test run has no real network", () => {
  it("refuses a request made with the global fetch, naming only the host", async () => {
    await expect(fetch("https://api.nekt.ai/api/v1/sources/facebook-ads-AbC1/?token=segredo")).rejects.toThrow(
      "Rede real bloqueada nos testes (api.nekt.ai); use um fetch simulado.",
    );
    await expect(fetch("não é uma url")).rejects.toThrow("(desconhecido)");
  });

  it("makes a Nekt client built without an injected fetch fail short instead of leaving the machine", async () => {
    const client = new NektAdsClient({ apiKey: "chave-ficticia-para-testes" });
    await expect(client.fetchSource("facebook-ads-AbC1")).rejects.toMatchObject({
      name: "AdsApiError",
      message: "Não foi possível falar com a Nekt.",
      retryable: true,
    });
  });
});
