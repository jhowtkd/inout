"use client";

import type { ReactNode, Ref } from "react";
import { AppShell } from "@astryxdesign/core/AppShell";
import { HStack, Layout, LayoutContent, LayoutFooter, LayoutHeader, LayoutPanel } from "@astryxdesign/core/Layout";
import { AppSideNav, type AppNavProps } from "./AppSideNav";
import { FrameMenu } from "./FrameMenu";
import { useIsCompact } from "./useViewport";

/**
 * The frame around every signed-in screen (#160). It only says where each part goes; what a part shows and
 * does belongs to the screen that fills it.
 *
 *   >= 1280  menu | content | agent, three boxes of fixed width, with `top` over the agent. Only the content
 *            scrolls. The measures are in src/app/frame.css
 *   <  1280  the previous layout: AppSideNav beside the content (a drawer on the phone). `top` and `agent`
 *            are left out, and the screen offers both its own way
 *
 * Crossing the width swaps the parts around the content and never the content, so nothing typed or open is lost.
 */
export function WorkspaceFrame({
  nav,
  top,
  agent,
  header,
  footer,
  contentRef,
  children,
  overlays,
}: {
  nav: AppNavProps;
  /** Commands offered on every screen: search and new task. */
  top: ReactNode;
  agent: ReactNode;
  /** Title of the screen and its own controls. */
  header: ReactNode;
  /** Phone tab bar. */
  footer?: ReactNode;
  contentRef?: Ref<HTMLDivElement>;
  children: ReactNode;
  /** Dialogs, drawers and sheets. */
  overlays?: ReactNode;
}) {
  const isCompact = useIsCompact();
  return (
    <>
      <AppShell
        className="inout-frame"
        height="fill"
        variant="elevated"
        mobileNav={{ breakpoint: "md" }}
        sideNav={
          isCompact ? (
            <AppSideNav {...nav} />
          ) : (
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
          height={isCompact ? "fill" : "auto"}
          header={
            <LayoutHeader hasDivider={isCompact} padding={isCompact ? 6 : 0} paddingBlockEnd={isCompact ? 5 : 8}>
              {header}
            </LayoutHeader>
          }
          content={
            <LayoutContent
              ref={contentRef}
              padding={isCompact ? 6 : 0}
              isScrollable={isCompact}
              className="inout-phone-scroll"
            >
              {children}
            </LayoutContent>
          }
          footer={
            footer ? (
              <LayoutFooter hasDivider padding={0}>
                {footer}
              </LayoutFooter>
            ) : undefined
          }
        />
        {overlays}
      </AppShell>
      {/* Beside the shell and not inside it: the shell's content is the page's `main`, and this is another landmark. */}
      {isCompact ? null : (
        <LayoutPanel className="inout-frame-agent" role="complementary" label="Agente" padding={0} isScrollable={false}>
          {agent}
        </LayoutPanel>
      )}
    </>
  );
}
