// No test may reach the real network: there is no Nekt key here and no test needs one. Every test that reads
// through a platform client injects its own `fetch` (or stubs the global one, as the sign-in tests do).
// This guard is what the global `fetch` is until then, so a client built without an injected one fails
// at once, with the host only, instead of leaving the machine.
const refuse = async (input: Parameters<typeof fetch>[0]): Promise<Response> => {
  let host = "desconhecido";
  try {
    host = new URL(input instanceof Request ? input.url : String(input)).hostname;
  } catch {
    // The address did not parse: the host stays unknown.
  }
  throw new Error(`Rede real bloqueada nos testes (${host}); use um fetch simulado.`);
};

globalThis.fetch = refuse as typeof fetch;
