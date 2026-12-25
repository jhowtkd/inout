"use client";

import { useRouter } from "next/navigation";
import { Button } from "@astryxdesign/core/Button";
import { useToast } from "@astryxdesign/core/Toast";
import { logoutAction } from "@/app/actions";
import { handleSignOutClick } from "./signOut";
import { useIsPhone } from "./useViewport";

/** Signs out through the logout action, showing the login screen only once the session is really gone. */
export function useSignOut(): () => void {
  const router = useRouter();
  const showToast = useToast();
  return () => {
    void handleSignOutClick({
      signOut: () => logoutAction(),
      showLogin: () => router.push("/login"),
      notifyError: (body) => showToast({ body, type: "error" }),
    });
  };
}

export function SignOutButton() {
  const signOut = useSignOut();
  const controlSize = useIsPhone() ? "md" : "sm";
  return <Button size={controlSize} variant="ghost" label="Sair" onClick={signOut} />;
}
