import { describe, expect, it } from "vitest";
import {
  hiddenClientErrorNotice,
  resolveQuickCreateClient,
} from "@/app/_components/workspace/quickCreateClient";

const LOJA = "loja-id";
const CLINICA = "clinica-id";

describe("resolveQuickCreateClient", () => {
  it("keeps the automatic first client while the person never chose", () => {
    expect(
      resolveQuickCreateClient({ pageClientId: null, chosenClientId: null, availableClientIds: [LOJA, CLINICA], hasChosen: false }),
    ).toBe(LOJA);
    expect(
      resolveQuickCreateClient({ pageClientId: null, chosenClientId: null, availableClientIds: [], hasChosen: false }),
    ).toBeNull();
  });

  it("keeps the person's choice while it is still in the list", () => {
    expect(
      resolveQuickCreateClient({ pageClientId: null, chosenClientId: CLINICA, availableClientIds: [LOJA, CLINICA], hasChosen: true }),
    ).toBe(CLINICA);
  });

  it("leaves the selection blank when the chosen client disappeared instead of switching to another", () => {
    // Loja Vento Sul was chosen and then archived elsewhere: the bar must not silently target Clínica Horizonte
    expect(
      resolveQuickCreateClient({ pageClientId: null, chosenClientId: LOJA, availableClientIds: [CLINICA], hasChosen: true }),
    ).toBeNull();
    expect(
      resolveQuickCreateClient({ pageClientId: null, chosenClientId: LOJA, availableClientIds: [], hasChosen: true }),
    ).toBeNull();
  });

  it("uses the page client whenever the selector is hidden", () => {
    expect(
      resolveQuickCreateClient({ pageClientId: LOJA, chosenClientId: CLINICA, availableClientIds: [CLINICA], hasChosen: true }),
    ).toBe(LOJA);
  });
});

describe("hiddenClientErrorNotice", () => {
  const ARCHIVED = "Cliente arquivado não recebe tarefas novas.";

  it("surfaces the client error as a notice when the selector is hidden", () => {
    expect(hiddenClientErrorNotice(false, { clientId: ARCHIVED })).toBe(ARCHIVED);
  });

  it("stays quiet when the selector shows the error inline or no client error came", () => {
    expect(hiddenClientErrorNotice(true, { clientId: ARCHIVED })).toBeNull();
    expect(hiddenClientErrorNotice(false, {})).toBeNull();
    // A title error has its own visible field even on a client page
    expect(hiddenClientErrorNotice(false, { title: "Título: obrigatório." })).toBeNull();
  });
});
