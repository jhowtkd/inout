"use client";

import { useLayoutEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { VStack } from "@astryxdesign/core/Layout";

/** The keyboard goes to whatever took the place of the notice or, without it, to the title of the screen. */
function focusInPlace(parent: HTMLElement | null, index: number): void {
  // Somebody already has it: the person moved on, or a dialog gave it back.
  if (document.activeElement && document.activeElement !== document.body) return;
  const inPlace = parent?.isConnected ? parent.children[index] : null;
  const target = inPlace instanceof HTMLElement ? inPlace : document.querySelector<HTMLElement>("h1");
  if (!target) return;
  if (!target.hasAttribute("tabindex")) target.tabIndex = -1;
  target.focus({ preventScroll: true });
}

/**
 * In the place of a part of the page that could not be read (#167), while the others stay as they are. "Tentar de novo"
 * asks the server for the page again: nothing typed or open is lost, and the notice leaves when the part comes.
 */
export function PartFailure({
  title,
  description = "O resto da página continua funcionando.",
}: {
  /** What could not be read, in the words of the screen. */
  title: string;
  /** What this failure takes away, when it is not only this block. */
  description?: string;
}) {
  const router = useRouter();
  const [isRetrying, startRetry] = useTransition();
  const [hasRetried, setHasRetried] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);

  useLayoutEffect(() => {
    const root = rootRef.current;
    return () => {
      // Still on the page at this point: the button takes the focus away with it.
      if (!root?.contains(document.activeElement)) return;
      const parent = root.parentElement;
      const index = parent ? [...parent.children].indexOf(root) : -1;
      queueMicrotask(() => focusInPlace(parent, index));
    };
  }, []);

  return (
    <VStack ref={rootRef} gap={0} role="alert" className="inout-part-failure">
      <Banner
        status="error"
        title={title}
        description={hasRetried && !isRetrying ? "Ainda não deu certo. Espere um pouco e tente de novo." : description}
        collapsible={false}
        endContent={
          <Button
            variant="secondary"
            size="lg"
            label="Tentar de novo"
            isLoading={isRetrying}
            onClick={() => {
              setHasRetried(true);
              startRetry(() => router.refresh());
            }}
          />
        }
      />
    </VStack>
  );
}
