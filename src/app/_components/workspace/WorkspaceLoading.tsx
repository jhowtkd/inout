"use client";

import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { Heading } from "@astryxdesign/core/Heading";
import { Icon } from "@astryxdesign/core/Icon";
import { HStack, VStack } from "@astryxdesign/core/Layout";
import { Skeleton } from "@astryxdesign/core/Skeleton";
import { Spinner } from "@astryxdesign/core/Spinner";
import { Text } from "@astryxdesign/core/Text";
import { VisuallyHidden } from "@astryxdesign/core/VisuallyHidden";
import type { AuthUser } from "@/auth/users";
import { DESTINATIONS, PlusIcon } from "./FrameMarks";
import type { AppNavProps } from "./frameNav";
import { WorkspaceFrame } from "./WorkspaceFrame";

const nothing = () => undefined;

/**
 * What a signed-in screen shows from the first moment until its data comes (#167): the same frame, with the name of the
 * screen and boxes where the content goes. It holds nothing but who is signed in, and nothing in it answers a click yet.
 *
 * No script runs in it: React leaves a fallback of the server as it came. So both shapes of the frame travel, and
 * frame.css shows the one of the window.
 */
export function WorkspaceLoading(props: LoadingProps) {
  return (
    <>
      <VisuallyHidden role="status">Carregando a página…</VisuallyHidden>
      <div inert className="inout-loading inout-loading-wide">
        <LoadingFrame {...props} isCompact={false} />
      </div>
      <div inert className="inout-loading inout-loading-compact">
        <LoadingFrame {...props} isCompact />
      </div>
    </>
  );
}

interface LoadingProps {
  user: AuthUser;
  navView: AppNavProps["navView"];
  /** Defaults to the name of the screen in the menu. */
  title?: string;
}

function LoadingFrame({ user, navView, title, isCompact }: LoadingProps & { isCompact: boolean }) {
  // That screen has the small title, and it would shrink when the data comes.
  const isPlain = navView === "activityTypes";
  return (
    <WorkspaceFrame
      isCompact={isCompact}
      nav={{ user, isAdmin: user.role === "admin", alertCount: null, navView, onNavigate: nothing }}
      top={
        <>
          <Button
            className="inout-frame-search"
            variant="ghost"
            size="lg"
            isIconOnly={isCompact}
            label="Buscar"
            icon={<Icon icon="search" />}
          />
          <Button
            className="inout-frame-new"
            variant="secondary"
            size="lg"
            isIconOnly={isCompact}
            label="Nova tarefa"
            icon={isCompact ? <Icon icon={PlusIcon} /> : undefined}
          />
        </>
      }
      agent={{ lastRun: "loading", today: "" }}
      header={
        <VStack gap={2}>
          <Heading level={1} {...(isPlain ? {} : { type: isCompact ? "display-3" : "display-1", weight: "bold" })}>
            {title ?? DESTINATIONS.find(({ view }) => view === navView)?.label ?? "Cliente"}
          </Heading>
          <HStack gap={2} vAlign="center">
            <Spinner size="sm" aria-label="Carregando" />
            <Text type="large" weight="normal" color="secondary">
              Carregando…
            </Text>
          </HStack>
        </VStack>
      }
    >
      <VStack gap={isCompact ? 5 : 6}>
        <Skeleton height={96} radius={3} index={0} />
        <Card padding={5} elevation="high">
          <VStack gap={4}>
            <Skeleton height={44} radius={2} index={1} />
            <Skeleton height={44} radius={2} index={2} />
            <Skeleton height={44} radius={2} index={3} />
          </VStack>
        </Card>
      </VStack>
    </WorkspaceFrame>
  );
}
