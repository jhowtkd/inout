"use client";

import { useRouter } from "next/navigation";
import { useToast } from "@astryxdesign/core/Toast";
import { logoutAction } from "@/app/actions";
import { handleSignOutClick } from "./signOut";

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
