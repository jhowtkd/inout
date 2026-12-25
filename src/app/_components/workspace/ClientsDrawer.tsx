"use client";

import { useRef, useState } from "react";
import { flushSync } from "react-dom";
import { Button } from "@astryxdesign/core/Button";
import { Icon } from "@astryxdesign/core/Icon";
import { MobileNav } from "@astryxdesign/core/MobileNav";
import { ClientNavSection, type ClientNavProps } from "./ClientNav";
import { ClientsIcon } from "./FrameMarks";

/** "Clientes" on the top below 1280 px: the list of the menu, in a drawer, until its own screen exists (#177). */
export function ClientsDrawer({ onSelectClient, onCreateClient, ...clients }: ClientNavProps) {
  const [isOpen, setIsOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  // Flushed so the drawer is gone before the focus returns, and before a dialog takes it from here: under a
  // modal the page is inert.
  const close = () => {
    flushSync(() => setIsOpen(false));
    triggerRef.current?.focus();
  };
  return (
    <>
      <Button
        ref={triggerRef}
        variant="ghost"
        size="lg"
        isIconOnly
        label="Clientes"
        tooltip="Clientes"
        icon={<Icon icon={ClientsIcon} />}
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        onClick={() => setIsOpen(true)}
      />
      {isOpen ? (
        <MobileNav
          isOpen
          side="start"
          label="Clientes"
          onOpenChange={(open) => {
            if (!open) close();
          }}
        >
          <ClientNavSection
            {...clients}
            size="lg"
            onSelectClient={(slug) => {
              close();
              onSelectClient(slug);
            }}
            onCreateClient={() => {
              close();
              onCreateClient();
            }}
          />
        </MobileNav>
      ) : null}
    </>
  );
}
