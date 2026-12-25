"use client";

import { Avatar } from "@astryxdesign/core/Avatar";
import { Button } from "@astryxdesign/core/Button";
import { DropdownMenu } from "@astryxdesign/core/DropdownMenu";
import { HStack } from "@astryxdesign/core/Layout";
import { Text } from "@astryxdesign/core/Text";
import { useThemeMode } from "@/app/providers";
import type { AuthUser } from "@/auth/users";
import { useSignOut } from "./SignOutButton";

/** Whoever is signed in, at the foot of the menu, with the commands of the account: theme, settings and sign out. */
export function ProfileMenu({ user, isAdmin }: { user: AuthUser; isAdmin: boolean }) {
  const { toggleMode } = useThemeMode();
  const signOut = useSignOut();
  const name = user.name ?? user.email;
  return (
    <DropdownMenu
      placement="above"
      renderTrigger={(trigger) => (
        <Button {...trigger} className="inout-frame-profile" variant="ghost" size="lg" width="100%" label={`Perfil de ${name}`}>
          <HStack as="span" gap={3} vAlign="center" width="100%">
            <Avatar name={name} src={user.avatarUrl ?? undefined} size={32} tooltip={false} />
            <Text as="span" color="secondary" maxLines={1}>
              {name}
            </Text>
          </HStack>
        </Button>
      )}
      items={[
        {
          type: "section",
          title: user.email,
          items: [
            { label: "Trocar tema", onClick: toggleMode },
            ...(isAdmin ? [{ label: "Tipos de atividade", href: "/configuracoes/tipos-de-atividade" }] : []),
            { label: "Sair", onClick: signOut },
          ],
        },
      ]}
    />
  );
}
