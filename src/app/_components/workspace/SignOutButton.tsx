"use client";

import { useRouter } from "next/navigation";
import { Button } from "@astryxdesign/core/Button";
import { logoutAction } from "@/app/actions";

/** Signs out through the logout action, then shows the login screen even if the session was already gone. */
export function SignOutButton() {
  const router = useRouter();
  return (
    <Button
      size="sm"
      variant="ghost"
      label="Sair"
      onClick={() => {
        void logoutAction().finally(() => router.push("/login"));
      }}
    />
  );
}
