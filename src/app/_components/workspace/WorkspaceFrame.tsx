"use client";

import { useMemo, useRef, useState, type ComponentProps, type ReactNode, type Ref } from "react";
import { AppShell } from "@astryxdesign/core/AppShell";
import { BottomSheet } from "@astryxdesign/core/BottomSheet";
import { HStack, Layout, LayoutContent, LayoutHeader, LayoutPanel, StackItem, VStack } from "@astryxdesign/core/Layout";
import { Text } from "@astryxdesign/core/Text";
import type { AppNavProps } from "./frameNav";
import { CompanionPanel } from "./CompanionPanel";
import { Dock } from "./Dock";
import { InoutMark } from "./FrameMarks";
import { FrameMenu } from "./FrameMenu";
import { ProfileMenu } from "./ProfileMenu";
import { ScreenKeeper } from "./ScreenKeeper";
import { IsCompactShape, useIsCompact, useIsWindowRead } from "./useViewport";

/**
 * The frame around every signed-in screen (#160). It only says where each part goes; what a part shows and
 * does belongs to the screen that fills it.
 *
 *   >= 1280  menu | content | agent, three boxes of fixed width, with `top` over the agent. Only the content
 *            scrolls
 *   <  1280  phone and tablet alike: the mark, `top` and the profile over one column of at most 680 px, and the dock (agent and tabs) over its foot. The page itself scrolls, and the
 *            conversation opens in a sheet
 *
 * The measures are in src/app/frame.css. Crossing the width swaps the parts around the content and never the
 * content, so nothing typed or open is lost.
 *
 * The server does not know the width, so the page comes with the parts of both shapes (#237) and frame.css takes the
 * other one off the screen, the keyboard and the screen reader. The first render that reads the window drops it; what
 * was on the screen stays the same element.
 *
 * `task` takes the place of the header and the content (#173). They stay mounted and hidden behind it, so closing it
 * gives back the same lines, the same scroll and the focus. Below 1280 px it brings its own top.
 */
export function WorkspaceFrame({
  nav,
  top,
  agent,
  header,
  contentRef,
  children,
  task,
  overlays,
  isCompact: isCompactShape,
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
  /** The open task (TaskPanel); null while the screen is what is on. */
  task?: ReactNode;
  /** Dialogs, drawers and sheets. */
  overlays?: ReactNode;
  /** The shape of the frame; without it, the one of the window. */
  isCompact?: boolean;
}) {
  const isCompactWindow = useIsCompact();
  const isCompact = isCompactShape ?? isCompactWindow;
  const hasBothShapes = !useIsWindowRead() && isCompactShape === undefined;
  const hasCompactParts = isCompact || hasBothShapes;
  const hasWideParts = !isCompact || hasBothShapes;
  const [isAgentOpen, setIsAgentOpen] = useState(false);
  const agentTriggerRef = useRef<HTMLButtonElement | null>(null);
  const screenRef = useRef<HTMLDivElement | null>(null);
  const taskRef = useRef<HTMLDivElement | null>(null);
  // The sheet gives the focus back when it is done sliding: by then a task opened from the conversation has it.
  const sheetReturnRef = useMemo(
    () => ({
      get current() {
        return taskRef.current?.querySelector<HTMLElement>("h1") ?? agentTriggerRef.current;
      },
    }),
    [],
  );
  const hasTask = Boolean(task);
  const { user, isAdmin, alertCount, onNavigate } = nav;
  return (
    <>
      <AppShell
        className="inout-frame"
        height={isCompact ? "auto" : "fill"}
        variant="elevated"
        mobileNav={false}
        // Not in topNav: beside a sideNav, that slot makes the shell paint a box of its own behind the content.
        banner={
          hasCompactParts ? (
            <IsCompactShape value={true}>
              <HStack className="inout-frame-bar" gap={1} vAlign="center" data-task={hasTask ? "" : undefined}>
                {hasTask ? null : (
                  <StackItem size="fill">
                    <HStack gap={2} vAlign="center">
                      <InoutMark />
                      <Text size="xl" weight="bold">
                        Inout
                      </Text>
                    </HStack>
                  </StackItem>
                )}
                {/* Always here: with a task open its buttons leave (frame.css), and Ctrl K still answers. */}
                {top}
                {hasTask ? null : <ProfileMenu user={user} isAdmin={isAdmin} isOnTop />}
              </HStack>
            </IsCompactShape>
          ) : undefined
        }
        sideNav={
          hasWideParts ? (
            <IsCompactShape value={false}>
              <FrameMenu {...nav} />
              <HStack as="header" className="inout-frame-top" gap={3} vAlign="center" hAlign="end">
                {top}
              </HStack>
            </IsCompactShape>
          ) : undefined
        }
      >
        <ScreenKeeper
          isCovered={hasTask}
          screenRef={screenRef}
          isAgentOpen={isAgentOpen}
          agentButtonRef={agentTriggerRef}
        />
        <Layout
          ref={screenRef}
          hidden={hasTask}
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
        {hasTask ? (
          <VStack ref={taskRef} className="inout-frame-sheet">
            {task}
          </VStack>
        ) : null}
        {isCompact ? (
          <BottomSheet
            isOpen={isAgentOpen}
            onOpenChange={setIsAgentOpen}
            finalFocusRef={sheetReturnRef}
            label="Seu agente"
            height="tall"
            padding={0}
          >
            <CompanionPanel
              {...agent}
              onOpenTask={(code) => {
                // The task is the page under the sheet.
                setIsAgentOpen(false);
                agent.onOpenTask?.(code);
              }}
              onClose={() => setIsAgentOpen(false)}
            />
          </BottomSheet>
        ) : null}
        {overlays}
      </AppShell>
      {/* Beside the shell and not inside it: the shell's content is the page's `main`, and these are landmarks of their own. */}
      {hasCompactParts ? (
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
      ) : null}
      {hasWideParts ? (
        <LayoutPanel className="inout-frame-agent" role="complementary" label="Agente" padding={0} isScrollable={false}>
          <IsCompactShape value={false}>
            <CompanionPanel {...agent} isDocked />
          </IsCompactShape>
        </LayoutPanel>
      ) : null}
    </>
  );
}
