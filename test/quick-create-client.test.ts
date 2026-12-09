import { describe, expect, it } from "vitest";
import {
  hiddenClientErrorNotice,
  resolveQuickCreateClient,
} from "@/app/_components/workspace/quickCreateClient";

const LOJA = "loja-id";
const CLINICA = "clinica-id";

describe("resolveQuickCreateClient", () => {
  it("keeps the first client shown while the person never chose", () => {
    expect(
      resolveQuickCreateClient({ pageClientId: null, pageClientMissing: false, chosenClientId: null, initialClientId: LOJA, availableClientIds: [LOJA, CLINICA], hasChosen: false }),
    ).toBe(LOJA);
    expect(
      resolveQuickCreateClient({ pageClientId: null, pageClientMissing: false, chosenClientId: null, initialClientId: null, availableClientIds: [], hasChosen: false }),
    ).toBeNull();
  });

  it("does not move the target when the list is reordered between updates", () => {
    // The bar opened on Clínica Horizonte; another person renamed Loja Vento Sul to "A Loja Vento Sul", so the
    // next update lists the shop first. The draft still targets the clinic.
    expect(
      resolveQuickCreateClient({ pageClientId: null, pageClientMissing: false, chosenClientId: null, initialClientId: CLINICA, availableClientIds: [CLINICA, LOJA], hasChosen: false }),
    ).toBe(CLINICA);
    expect(
      resolveQuickCreateClient({ pageClientId: null, pageClientMissing: false, chosenClientId: null, initialClientId: CLINICA, availableClientIds: [LOJA, CLINICA], hasChosen: false }),
    ).toBe(CLINICA);
  });

  it("leaves the selection blank when the initial client disappeared instead of switching to another", () => {
    // Clínica Horizonte was the first client shown and then was archived elsewhere: the bar must not silently
    // target Loja Vento Sul; the person picks again and the typed title stays
    expect(
      resolveQuickCreateClient({ pageClientId: null, pageClientMissing: false, chosenClientId: null, initialClientId: CLINICA, availableClientIds: [LOJA], hasChosen: false }),
    ).toBeNull();
    expect(
      resolveQuickCreateClient({ pageClientId: null, pageClientMissing: false, chosenClientId: null, initialClientId: CLINICA, availableClientIds: [], hasChosen: false }),
    ).toBeNull();
  });

  it("keeps the person's choice while it is still in the list", () => {
    expect(
      resolveQuickCreateClient({ pageClientId: null, pageClientMissing: false, chosenClientId: CLINICA, initialClientId: LOJA, availableClientIds: [LOJA, CLINICA], hasChosen: true }),
    ).toBe(CLINICA);
  });

  it("leaves the selection blank when the chosen client disappeared instead of switching to another", () => {
    // Loja Vento Sul was chosen and then archived elsewhere: the bar must not silently target Clínica Horizonte
    expect(
      resolveQuickCreateClient({ pageClientId: null, pageClientMissing: false, chosenClientId: LOJA, initialClientId: LOJA, availableClientIds: [CLINICA], hasChosen: true }),
    ).toBeNull();
    expect(
      resolveQuickCreateClient({ pageClientId: null, pageClientMissing: false, chosenClientId: LOJA, initialClientId: LOJA, availableClientIds: [], hasChosen: true }),
    ).toBeNull();
  });

  it("uses the page client whenever the selector is hidden", () => {
    expect(
      resolveQuickCreateClient({ pageClientId: LOJA, pageClientMissing: false, chosenClientId: CLINICA, initialClientId: CLINICA, availableClientIds: [CLINICA], hasChosen: true }),
    ).toBe(LOJA);
  });

  it("leaves the selection blank when the page client disappeared, until an explicit choice", () => {
    // Loja Vento Sul was the open page and then was archived elsewhere: the draft keeps its title but loses its
    // destination, and Clínica Horizonte stays listed yet must not silently take the draft
    expect(
      resolveQuickCreateClient({ pageClientId: null, pageClientMissing: true, chosenClientId: null, initialClientId: CLINICA, availableClientIds: [CLINICA], hasChosen: false }),
    ).toBeNull();
    expect(
      resolveQuickCreateClient({ pageClientId: null, pageClientMissing: true, chosenClientId: null, initialClientId: CLINICA, availableClientIds: [], hasChosen: false }),
    ).toBeNull();
    // Picking a client after the loss restores creation; if that pick disappears too, the bar goes blank again
    // instead of falling back to another client
    expect(
      resolveQuickCreateClient({ pageClientId: null, pageClientMissing: true, chosenClientId: CLINICA, initialClientId: CLINICA, availableClientIds: [CLINICA], hasChosen: true }),
    ).toBe(CLINICA);
    expect(
      resolveQuickCreateClient({ pageClientId: null, pageClientMissing: true, chosenClientId: LOJA, initialClientId: CLINICA, availableClientIds: [CLINICA], hasChosen: true }),
    ).toBeNull();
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
