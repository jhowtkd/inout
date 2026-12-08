"use client";

import { useRouter } from "next/navigation";
import { Button } from "@astryxdesign/core/Button";
import { logoutAction } from "@/app/actions";
import { useActionFeedback } from "./useActionFeedback";
import { shouldShowLoginAfterLogout } from "./signOut";

/** Signs out through the logout action, showing the login screen only once the session is really gone. */
export function SignOutButton() {
  const router = useRouter();
  const runAction = useActionFeedback();
  return (
    <Button
      size="sm"
      variant="ghost"
      label="Sair"
      onClick={() => {
        void (async () => {
          const result = await runAction(logoutAction());
          if (shouldShowLoginAfterLogout(result)) router.push("/login");
        })();
      }}
    />
  );
}
