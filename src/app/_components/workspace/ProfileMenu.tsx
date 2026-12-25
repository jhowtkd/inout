"use client";

import { Avatar } from "@astryxdesign/core/Avatar";
import { Button } from "@astryxdesign/core/Button";
import { DropdownMenu } from "@astryxdesign/core/DropdownMenu";
import { HStack } from "@astryxdesign/core/Layout";
import { Text } from "@astryxdesign/core/Text";
import { useThemeMode } from "@/app/providers";
import type { AuthUser } from "@/auth/users";
import { useSignOut } from "./useSignOut";

/**
 * Whoever is signed in, with the commands of the account: theme, settings and sign out. At the foot of the menu;
 * below 1280 px, just the picture at the end of the top.
 */
export function ProfileMenu({
  user,
  isAdmin,
  isOnTop = false,
}: {
  user: AuthUser;
  isAdmin: boolean;
  isOnTop?: boolean;
}) {
  const { toggleMode } = useThemeMode();
  const signOut = useSignOut();
  const name = user.name ?? user.email;
  return (
    <DropdownMenu
      placement={isOnTop ? "below" : "above"}
      alignment={isOnTop ? "end" : "start"}
      menuWidth={isOnTop ? 220 : undefined}
      renderTrigger={(trigger) => isOnTop ? (
        <Button
          {...trigger}
          className="inout-frame-picture"
          variant="ghost"
          size="lg"
          isIconOnly
          label={`Perfil de ${name}`}
          icon={<Avatar name={name} src={user.avatarUrl ?? undefined} size={32} tooltip={false} />}
        />
      ) : (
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
