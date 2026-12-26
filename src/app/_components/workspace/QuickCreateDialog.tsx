"use client";

import { useRef } from "react";
import { flushSync } from "react-dom";
import { BottomSheet } from "@astryxdesign/core/BottomSheet";
import { Button } from "@astryxdesign/core/Button";
import { Dialog, DialogHeader } from "@astryxdesign/core/Dialog";
import { Heading } from "@astryxdesign/core/Heading";
import { Icon } from "@astryxdesign/core/Icon";
import { HStack, Layout, LayoutContent, VStack } from "@astryxdesign/core/Layout";
import type { ClientSummary, Workstream } from "@/data/types";
import { PlusIcon } from "./FrameMarks";
import { PartFailure } from "./PartFailure";
import { QuickCreateBar } from "./QuickCreateBar";
import type { QuickCreate } from "./useQuickCreate";
import { useIsCompact, useIsPhone } from "./useViewport";

/**
 * "Nova tarefa" on top of every screen: the quick create form over whatever is open, with the same drafts per
 * client; a sheet on the phone, like the other forms. Closing keeps the draft; creating closes it.
 */
export function QuickCreateDialog({
  isOpen,
  onOpenChange,
  hasFailed = false,
  ...form
}: {
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
  /** The clients and the fronts could not be read: there is nothing to choose from. */
  hasFailed?: boolean;
  clients: ClientSummary[];
  workstreams: Workstream[];
  today: string;
  quickCreate: QuickCreate;
}) {
  const isCompact = useIsCompact();
  const isPhone = useIsPhone();
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  // Flushed so the dialog is gone before the focus returns: under a modal the page is inert. It always goes
  // to the button, also when the command palette, gone by now, was what opened the form.
  const close = () => {
    flushSync(() => onOpenChange(false));
    triggerRef.current?.focus();
  };
  const onDismiss = (open: boolean) => {
    if (!open) close();
  };
  const body = hasFailed ? (
    <PartFailure
      title="Não foi possível carregar os clientes"
      description="Sem eles, não dá para escolher de quem é a tarefa. O que você já escreveu continua guardado."
    />
  ) : (
    <QuickCreateBar {...form} onDone={close} />
  );
  return (
    <>
      <Button
        ref={triggerRef}
        className="inout-frame-new"
        variant="secondary"
        size="lg"
        label="Nova tarefa"
        isIconOnly={isCompact}
        tooltip={isCompact ? "Nova tarefa" : undefined}
        icon={isCompact ? <Icon icon={PlusIcon} /> : undefined}
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        onClick={() => onOpenChange(true)}
      />
      {!isOpen ? null : isPhone ? (
        <BottomSheet isOpen onOpenChange={onDismiss} label="Nova tarefa" purpose="form" padding={4}>
          <VStack gap={4}>
            <HStack hAlign="between" vAlign="center" gap={2}>
              <Heading level={2}>Nova tarefa</Heading>
              <Button
                size="lg"
                variant="ghost"
                isIconOnly
                label="Fechar"
                icon={<Icon icon="close" color="inherit" />}
                onClick={close}
              />
            </HStack>
            {body}
          </VStack>
        </BottomSheet>
      ) : (
        <Dialog isOpen onOpenChange={onDismiss} purpose="form" width={560}>
          <Layout
            header={<DialogHeader title="Nova tarefa" onOpenChange={close} />}
            content={<LayoutContent>{body}</LayoutContent>}
          />
        </Dialog>
      )}
    </>
  );
}
