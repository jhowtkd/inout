"use client";

import { useRef, useState, type ComponentProps, type ReactNode, type Ref } from "react";
import { AppShell } from "@astryxdesign/core/AppShell";
import { BottomSheet } from "@astryxdesign/core/BottomSheet";
import { HStack, Layout, LayoutContent, LayoutHeader, LayoutPanel, StackItem } from "@astryxdesign/core/Layout";
import { Text } from "@astryxdesign/core/Text";
import type { AppNavProps } from "./ClientNav";
import { ClientsDrawer } from "./ClientsDrawer";
import { CompanionPanel } from "./CompanionPanel";
import { Dock } from "./Dock";
import { InoutMark } from "./FrameMarks";
import { FrameMenu } from "./FrameMenu";
import { ProfileMenu } from "./ProfileMenu";
import { useIsCompact } from "./useViewport";

/**
 * The frame around every signed-in screen (#160). It only says where each part goes; what a part shows and
 * does belongs to the screen that fills it.
 *
 *   >= 1280  menu | content | agent, three boxes of fixed width, with `top` over the agent. Only the content
 *            scrolls
 *   <  1280  phone and tablet alike: the mark, the clients, `top` and the profile over one column of at most
 *            680 px, and the dock (agent and tabs) over its foot. The page itself scrolls, and the
 *            conversation opens in a sheet
 *
 * The measures are in src/app/frame.css. Crossing the width swaps the parts around the content and never the
 * content, so nothing typed or open is lost.
 */
export function WorkspaceFrame({
  nav,
  top,
  agent,
  header,
  contentRef,
  children,
  overlays,
}: {
  nav: AppNavProps;
  /** Commands offered on every screen: search and new task. */
  top: ReactNode;
  /** The conversation. The frame chooses its box: beside the content, or the sheet the dock opens. */
  agent: Omit<ComponentProps<typeof CompanionPanel>, "isDocked" | "onClose">;
  /** Title of the screen and its own controls. */
  header: ReactNode;
  contentRef?: Ref<HTMLDivElement>;
  children: ReactNode;
  /** Dialogs, drawers and sheets. */
  overlays?: ReactNode;
}) {
  const isCompact = useIsCompact();
  const [isAgentOpen, setIsAgentOpen] = useState(false);
  const agentTriggerRef = useRef<HTMLButtonElement | null>(null);
  const { user, isAdmin, alertCount, onNavigate, ...clients } = nav;
  return (
    <>
      <AppShell
        className="inout-frame"
        height={isCompact ? "auto" : "fill"}
        variant="elevated"
        mobileNav={false}
        topNav={
          isCompact ? (
            <HStack className="inout-frame-bar" gap={1} vAlign="center">
              <StackItem size="fill">
                <HStack gap={2} vAlign="center">
                  <InoutMark />
                  <Text size="xl" weight="bold">
                    Inout
                  </Text>
                </HStack>
              </StackItem>
              <ClientsDrawer {...clients} />
              {top}
              <ProfileMenu user={user} isAdmin={isAdmin} isOnTop />
            </HStack>
          ) : undefined
        }
        sideNav={
          isCompact ? undefined : (
            <>
              <FrameMenu {...nav} />
              <HStack as="header" className="inout-frame-top" gap={3} vAlign="center" hAlign="end">
                {top}
              </HStack>
            </>
          )
        }
      >
        <Layout
          className="inout-frame-sheet"
          height="auto"
          header={
            <LayoutHeader hasDivider={false} padding={0} paddingBlockEnd={isCompact ? 5 : 8}>
              {header}
            </LayoutHeader>
          }
          content={
            <LayoutContent ref={contentRef} padding={0} isScrollable={false} className="inout-frame-content">
              {children}
            </LayoutContent>
          }
        />
        {isCompact ? (
          <BottomSheet
            isOpen={isAgentOpen}
            onOpenChange={setIsAgentOpen}
            finalFocusRef={agentTriggerRef}
            label="Seu agente"
            height="tall"
            padding={0}
          >
            <CompanionPanel {...agent} onClose={() => setIsAgentOpen(false)} />
          </BottomSheet>
        ) : null}
        {overlays}
      </AppShell>
      {/* Beside the shell and not inside it: the shell's content is the page's `main`, and these are landmarks of their own. */}
      {isCompact ? (
        <Dock
          navView={nav.navView}
          alertCount={alertCount}
          onNavigate={onNavigate}
          lastRun={agent.lastRun}
          lastRunReadAt={agent.lastRunReadAt}
          isAsking={Boolean(agent.assistant?.pending)}
          notice={agent.notice?.text}
          isAgentOpen={isAgentOpen}
          onOpenAgent={() => setIsAgentOpen(true)}
          agentRef={agentTriggerRef}
        />
      ) : (
        <LayoutPanel className="inout-frame-agent" role="complementary" label="Agente" padding={0} isScrollable={false}>
          <CompanionPanel {...agent} isDocked />
        </LayoutPanel>
      )}
    </>
  );
}
