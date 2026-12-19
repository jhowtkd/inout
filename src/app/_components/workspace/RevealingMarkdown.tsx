"use client";

import { useEffect, useMemo, useState } from "react";
import { VStack } from "@astryxdesign/core/Layout";
import { Markdown, type MarkdownProps } from "@astryxdesign/core/Markdown";
import { VisuallyHidden } from "@astryxdesign/core/VisuallyHidden";

/** One word every 42 ms, matching the approved motion prototype. */
export const WORD_REVEAL_MS = 42;
const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";

// Replies may quote imported text. Keep destinations inert and never fetch remote images.
const replyComponents: MarkdownProps["components"] = {
  link: ({ children }) => <>{children}</>,
  image: ({ alt }) => <>{alt}</>,
};

// Marker appended to the visual layer while revealing: the Markdown parser turns it into the blue caret.
const CARET_MARKER = "▍";
const caretPlugins: NonNullable<MarkdownProps["inlinePlugins"]> = [
  {
    pattern: /▍/g,
    render: (_match, key) => (
      <VStack key={key} as="span" gap={0} className="inout-caret" aria-hidden="true" />
    ),
  },
];

function SafeMarkdown({ text, hasCaret = false }: { text: string; hasCaret?: boolean }) {
  return (
    <Markdown
      density="compact"
      headingLevelStart={4}
      components={replyComponents}
      inlinePlugins={hasCaret ? caretPlugins : undefined}
    >
      {text}
    </Markdown>
  );
}

function prefersReducedMotion(): boolean {
  return typeof window !== "undefined"
    && typeof window.matchMedia === "function"
    && window.matchMedia(REDUCED_MOTION_QUERY).matches;
}

/**
 * Reveals agent text word by word in the browser after it has already arrived (D6). The full text
 * enters the polite live region whole at once, so screen readers never wait for the visual reveal;
 * with prefers-reduced-motion (and on the server) the text shows in full immediately.
 */
export function RevealingMarkdown({ text, reveal = false }: { text: string; reveal?: boolean }) {
  const tokens = useMemo(() => text.match(/\S+\s*/gu) ?? [], [text]);
  const [visibleCount, setVisibleCount] = useState(() => (
    reveal && tokens.length > 0 && typeof window !== "undefined" && !prefersReducedMotion() ? 0 : tokens.length
  ));

  useEffect(() => {
    // SSR and reduced motion start at the full count; only the visual layer animates.
    if (!reveal || visibleCount >= tokens.length) return;
    const timer = setTimeout(() => {
      setVisibleCount((count) => Math.min(tokens.length, count + 1));
    }, WORD_REVEAL_MS);
    return () => clearTimeout(timer);
  }, [reveal, tokens.length, visibleCount]);

  // Persisted history and failures stay static and outside live regions.
  if (!reveal) return <SafeMarkdown text={text} />;

  const liveProps = { role: "status", "aria-live": "polite", "aria-atomic": true } as const;
  if (visibleCount >= tokens.length) {
    return (
      <VStack gap={0} {...liveProps}>
        <SafeMarkdown text={text} />
      </VStack>
    );
  }

  const partial = tokens.slice(0, visibleCount).join("");
  return (
    <VStack gap={0} {...liveProps}>
      <VStack gap={0} aria-hidden="true">
        {partial ? (
          <SafeMarkdown text={`${partial}${CARET_MARKER}`} hasCaret />
        ) : (
          <VStack as="span" gap={0} className="inout-caret" aria-hidden="true" />
        )}
      </VStack>
      <VisuallyHidden as="div">
        <SafeMarkdown text={text} />
      </VisuallyHidden>
    </VStack>
  );
}
