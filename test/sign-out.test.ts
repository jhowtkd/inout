import { describe, expect, it } from "vitest";
import { UNAUTHENTICATED_MESSAGE } from "@/auth/session";
import { shouldShowLoginAfterLogout } from "@/app/_components/workspace/signOut";

describe("shouldShowLoginAfterLogout", () => {
  it("shows the login screen after a successful sign-out", () => {
    expect(shouldShowLoginAfterLogout({ ok: true, data: null })).toBe(true);
  });

  it("shows the login screen when the server confirms there is no session left", () => {
    expect(
      shouldShowLoginAfterLogout({ ok: false, error: UNAUTHENTICATED_MESSAGE, fieldErrors: {} }),
    ).toBe(true);
  });

  it("stays put on any other failure, so a still-valid session is never mistaken for signed out", () => {
    // The database refused the delete: the session is still valid, so navigating to /login would bounce
    // straight back to the work area without a word
    expect(
      shouldShowLoginAfterLogout({
        ok: false,
        error: "Não foi possível salvar agora. Tente de novo.",
        fieldErrors: {},
      }),
    ).toBe(false);
    // The request never reached the server: same, the session may well still be valid
    expect(
      shouldShowLoginAfterLogout({
        ok: false,
        error: "Não foi possível falar com o servidor. Tente de novo.",
        fieldErrors: {},
      }),
    ).toBe(false);
  });
});
