/**
 * Takes the reader to a part of the screen that is already there, keyboard and screen reader included. `prepare`
 * changes what the part shows, before the screen goes to it.
 */
export function showSection(section: HTMLElement | null, prepare?: () => void) {
  // Asked from the agent's sheet, which gives the focus back to what opened it only after it has closed.
  const sheet = document.activeElement?.closest("dialog[open]");
  const show = () => {
    section?.focus({ preventScroll: true });
    section?.scrollIntoView?.({ block: "start" });
  };
  sheet?.addEventListener("close", () => requestAnimationFrame(show), { once: true });
  prepare?.();
  if (!sheet) show();
}
