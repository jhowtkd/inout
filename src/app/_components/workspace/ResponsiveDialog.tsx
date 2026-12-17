"use client";

import type { ReactNode } from "react";
import { BottomSheet } from "@astryxdesign/core/BottomSheet";
import { Dialog, DialogHeader } from "@astryxdesign/core/Dialog";
import { Heading } from "@astryxdesign/core/Heading";
import { Layout, LayoutContent, LayoutFooter, VStack } from "@astryxdesign/core/Layout";
import { useIsPhone } from "./useViewport";

/** A form dialog that rises as a BottomSheet on phone-sized screens. */
export function ResponsiveDialog({
  isOpen,
  onOpenChange,
  title,
  subtitle,
  footer,
  children,
}: {
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
  title: string;
  subtitle?: string;
  footer: ReactNode;
  children: ReactNode;
}) {
  const isPhone = useIsPhone();

  if (isPhone) {
    return (
      <BottomSheet isOpen={isOpen} onOpenChange={onOpenChange} label={title} purpose="form" height="tall" padding={4}>
        <VStack gap={4}>
          <Heading level={2}>{title}</Heading>
          {children}
          {footer}
        </VStack>
      </BottomSheet>
    );
  }

  return (
    <Dialog isOpen={isOpen} onOpenChange={onOpenChange} purpose="form" width={480}>
      <Layout
        header={<DialogHeader title={title} subtitle={subtitle} onOpenChange={onOpenChange} />}
        content={<LayoutContent>{children}</LayoutContent>}
        footer={<LayoutFooter>{footer}</LayoutFooter>}
      />
    </Dialog>
  );
}
