import { Component, type RefObject } from "react";

/** What scrolls: from 1280 px on, the `main` of the shell; below, the page. */
function scrollers(within: Element | null): HTMLElement[] {
  const main = within?.closest<HTMLElement>('[role="main"]');
  return main ? [main, document.documentElement] : [document.documentElement];
}

/** To the top, for what has just taken the place of a screen. */
export function scrollToTop(within: Element | null) {
  for (const element of scrollers(within)) element.scrollTop = 0;
}

interface ScreenKeeperProps {
  /** Something stands in the place of the screen, which stays mounted and hidden. */
  isCovered: boolean;
  screenRef: RefObject<HTMLElement | null>;
  /** The conversation is open in its sheet: what opens from there gives the focus back to the button of the sheet. */
  isAgentOpen: boolean;
  agentButtonRef: RefObject<HTMLElement | null>;
}

/**
 * Gives a covered screen back as it was: its scroll, and the focus to whoever opened what covered it. A class, because
 * only getSnapshotBeforeUpdate reads the page before the change, however it comes (a click, or the browser's Back).
 */
export class ScreenKeeper extends Component<ScreenKeeperProps> {
  private scroll: number[] = [];
  private opener: HTMLElement | null = null;

  getSnapshotBeforeUpdate(previous: ScreenKeeperProps) {
    if (previous.isCovered || !this.props.isCovered) return null;
    this.scroll = scrollers(this.props.screenRef.current).map((element) => element.scrollTop);
    this.opener = previous.isAgentOpen
      ? this.props.agentButtonRef.current
      : document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    return null;
  }

  componentDidUpdate(previous: ScreenKeeperProps) {
    // The task covers the screen before its entry is in the history, so what the browser keeps for the entry of the
    // screen is the top of the task. Below 1280 px, where the page scrolls, going back to it would undo the scroll
    // given back here: while covered, the entry asks the browser to leave the scroll alone.
    const mode = this.props.isCovered ? "manual" : "auto";
    if (window.history.scrollRestoration !== mode) window.history.scrollRestoration = mode;
    if (!previous.isCovered || this.props.isCovered) return;
    const screen = this.props.screenRef.current;
    scrollers(screen).forEach((element, index) => (element.scrollTop = this.scroll[index] ?? 0));
    const { opener } = this;
    this.scroll = [];
    this.opener = null;
    // Only a focus that went away with the task: one the person took elsewhere (the menu, the agent) stays there.
    if (document.activeElement !== document.body) return;
    if (opener && opener !== document.body) opener.focus({ preventScroll: true });
    if (document.activeElement !== document.body) return;
    // Nobody to give it back to (a direct link, a line that left the list): the title of the screen.
    const title = screen?.querySelector<HTMLElement>("h1");
    if (!title) return;
    title.tabIndex = -1;
    title.style.outline = "none";
    title.focus({ preventScroll: true });
  }

  // Gone with a task still open (to "Tipos de atividade"): the browser takes the scroll back.
  componentWillUnmount() {
    window.history.scrollRestoration = "auto";
  }

  render() {
    return null;
  }
}
