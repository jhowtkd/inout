"use client";

import { useRef } from "react";
import { flushSync } from "react-dom";
import { Button } from "@astryxdesign/core/Button";
import { Dialog, DialogHeader } from "@astryxdesign/core/Dialog";
import { Layout, LayoutContent } from "@astryxdesign/core/Layout";
import type { ClientSummary, Workstream } from "@/data/types";
import { QuickCreateBar } from "./QuickCreateBar";
import type { QuickCreate } from "./useQuickCreate";

/**
 * "Nova tarefa" on top of the three box layout: the quick create form over whatever screen is open, with the
 * same drafts per client. Closing keeps the draft; creating closes it.
 */
export function QuickCreateDialog({
  isOpen,
  onOpenChange,
  ...form
}: {
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
  clients: ClientSummary[];
  workstreams: Workstream[];
  today: string;
  quickCreate: QuickCreate;
}) {
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  // Flushed so the dialog is gone before the focus returns: under a modal the page is inert. It always goes
  // to the button, also when the command palette, gone by now, was what opened the form.
  const close = () => {
    flushSync(() => onOpenChange(false));
    triggerRef.current?.focus();
  };
  return (
    <>
      <Button
        ref={triggerRef}
        className="inout-frame-new"
        variant="secondary"
        size="lg"
        label="Nova tarefa"
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        onClick={() => onOpenChange(true)}
      />
      {isOpen ? (
        <Dialog
          isOpen
          onOpenChange={(open) => {
            if (!open) close();
          }}
          purpose="form"
          width={560}
        >
          <Layout
            header={<DialogHeader title="Nova tarefa" onOpenChange={close} />}
            content={
              <LayoutContent>
                <QuickCreateBar {...form} isInDialog onDone={close} />
              </LayoutContent>
            }
          />
        </Dialog>
      ) : null}
    </>
  );
}
