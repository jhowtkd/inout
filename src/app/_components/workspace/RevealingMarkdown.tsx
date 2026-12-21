"use client";

import { cloneElement, isValidElement, useEffect, useMemo, useState, type ReactNode } from "react";
import { VStack } from "@astryxdesign/core/Layout";
import { Link } from "@astryxdesign/core/Link";
import { Markdown, type MarkdownProps } from "@astryxdesign/core/Markdown";
import { VisuallyHidden } from "@astryxdesign/core/VisuallyHidden";

/** One word every 42 ms, matching the approved motion prototype. */
export const WORD_REVEAL_MS = 42;
const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";

/**
 * A task code cited in plain text (UX-28). Clicking opens the detail panel over the current screen,
 * so the conversation behind it stays mounted; the panel is the resolution — it is loaded server-side
 * for the signed-in user and says "Tarefa não encontrada" when the code has no task.
 */
function TaskCodeLink({ code, onOpenTask, children }: {
  code: string;
  onOpenTask: (code: string) => void;
  children: ReactNode;
}) {
  return (
    <Link
      label={`Abrir tarefa ${code}`}
      onClick={(event) => {
        event.preventDefault();
        onOpenTask(code);
      }}
    >
      {children}
    </Link>
  );
}

/** Existing links stay inert text (UX-28): a code inside one is unwrapped back to plain text. */
function stripTaskLinks(node: ReactNode): ReactNode {
  if (Array.isArray(node)) return node.map(stripTaskLinks);
  if (!isValidElement(node)) return node;
  const props = node.props as { children?: ReactNode };
  if (node.type === TaskCodeLink) return props.children ?? null;
  if (props.children === undefined) return node;
  return cloneElement(node, undefined, stripTaskLinks(props.children));
}

// Replies may quote imported text. Keep destinations inert and never fetch remote images.
const replyComponents: MarkdownProps["components"] = {
  link: ({ children }) => <>{stripTaskLinks(children)}</>,
  image: ({ alt }) => <>{alt}</>,
};

/** Same shape as the direct link (`?tarefa=`): IN- plus 1–9 digits, nothing glued to either side. */
const taskCodePlugin = (onOpenTask: (code: string) => void): NonNullable<MarkdownProps["inlinePlugins"]>[number] => ({
  pattern: /\bIN-\d{1,9}\b/gi,
  render: (match, key) => (
    <TaskCodeLink key={key} code={match[0].toUpperCase()} onOpenTask={onOpenTask}>
      {match[0]}
    </TaskCodeLink>
  ),
});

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

function SafeMarkdown({ text, hasCaret = false, onOpenTask }: {
  text: string;
  hasCaret?: boolean;
  onOpenTask?: (code: string) => void;
}) {
  const inlinePlugins = useMemo<NonNullable<MarkdownProps["inlinePlugins"]>>(() => [
    ...(hasCaret ? caretPlugins : []),
    ...(onOpenTask ? [taskCodePlugin(onOpenTask)] : []),
  ], [hasCaret, onOpenTask]);
  return (
    <Markdown
      density="compact"
      headingLevelStart={4}
      components={replyComponents}
      inlinePlugins={inlinePlugins.length ? inlinePlugins : undefined}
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
export function RevealingMarkdown({ text, reveal = false, onOpenTask }: {
  text: string;
  reveal?: boolean;
  /** Task codes in plain text become links; omitted in the hidden/partial layers so they stay unfocusable. */
  onOpenTask?: (code: string) => void;
}) {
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
  if (!reveal) return <SafeMarkdown text={text} onOpenTask={onOpenTask} />;

  const liveProps = { role: "status", "aria-live": "polite", "aria-atomic": true } as const;
  if (visibleCount >= tokens.length) {
    return (
      <VStack gap={0} {...liveProps}>
        <SafeMarkdown text={text} onOpenTask={onOpenTask} />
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
