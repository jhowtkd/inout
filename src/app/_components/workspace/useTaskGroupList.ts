"use client";

import { useEffect, useEffectEvent, useRef, useState } from "react";
import { listTaskGroupLinesAction } from "@/app/actions";
import { TASK_GROUP_FIRST_SIZE, TASK_GROUP_PAGE_SIZE, type TaskGroupList, type TaskGroupListInput, type TaskLine } from "@/data/types";
import { useLoadMoreFocus } from "./useLoadMoreFocus";

/** Pause before asking again when the server is still on the day before: two clocks are never exactly equal. */
const CLOCK_SKEW_MS = 60_000;

interface GroupListState {
  /** What the page brought last. */
  landed: TaskGroupList;
  queryKey: string;
  /** What is on screen. */
  list: TaskGroupList;
  /** The page data `list` already includes; behind `landed` until the longer list is read again. */
  includes: TaskGroupList;
  /** How many lines should be on screen, when there are that many. */
  wanted: number;
  /** The lines on screen when "Mostrar mais" was pressed, while its answer does not come. */
  moreFrom: readonly TaskLine[] | null;
  hasFailed: boolean;
}

const startFrom = (landed: TaskGroupList, queryKey: string): GroupListState => ({
  landed,
  queryKey,
  list: landed,
  includes: landed,
  wanted: Math.max(landed.lines.length, TASK_GROUP_FIRST_SIZE),
  moreFrom: null,
  hasFailed: false,
});

/**
 * The group on screen: what the page brought, then what "Mostrar mais" and the turn of the day ask for. Counts and
 * lines are only ever replaced together, by one answer that starts at the first line, so they never speak of two
 * different days and no task repeats or is skipped.
 *
 * It asks through an action, not by refreshing the page: a failed page refresh reloads it, and with it goes any text
 * not saved yet. A failed answer leaves everything as it was, and coming back to the tab tries again.
 */
export function useTaskGroupList(
  landed: TaskGroupList,
  filter: Omit<TaskGroupListInput, "group" | "shown">,
  today: string,
) {
  const queryKey = JSON.stringify([filter, landed.group]);
  const [state, setState] = useState(() => startFrom(landed, queryKey));
  /** Goes up when the person comes back to the tab, to try again what is still behind. */
  const [attempt, setAttempt] = useState(0);
  const skewRetriedOn = useRef<string | null>(null);
  const { announcement, afterBatchLoaded, afterBatchFailed, retryRefFor, clearLoadMoreFocus } = useLoadMoreFocus<"more">();

  if (landed !== state.landed) {
    if (queryKey !== state.queryKey) {
      clearLoadMoreFocus();
      setState(startFrom(landed, queryKey));
    } else if (Math.min(state.wanted, landed.counts[landed.group]) > landed.lines.length) {
      // The page always brings the first lines. With more of them on screen, those stay until all come again.
      setState({ ...state, landed });
    } else {
      setState(startFrom(landed, queryKey));
    }
  }

  /** Reads the group again when what is on screen is short, older than the page or from another day. */
  const askIfBehind = useEffectEvent((): Promise<TaskGroupList | null> | undefined => {
    const { list, includes, wanted } = state;
    const isShort = list.lines.length < Math.min(wanted, list.counts[list.group]);
    if (!isShort && includes === landed && list.today === today) return undefined;
    return listTaskGroupLinesAction({ ...filter, group: list.group, shown: wanted })
      .then((result) => (result.ok ? result.data : null))
      .catch(() => null);
  });

  const receive = useEffectEvent((answer: TaskGroupList | null, askAgain: () => void) => {
    const { list, includes, moreFrom } = state;
    if (!answer) {
      // What the page brought is newer than a longer list that could not be read again.
      setState((now) =>
        includes === landed
          ? { ...now, wanted: Math.max(list.lines.length, TASK_GROUP_FIRST_SIZE), moreFrom: null, hasFailed: moreFrom !== null }
          : startFrom(landed, queryKey),
      );
      if (moreFrom && includes === landed) afterBatchFailed("more");
      return;
    }
    setState((now) => ({ ...now, list: answer, includes: landed, moreFrom: null, hasFailed: false }));
    if (moreFrom) {
      const known = new Set(moreFrom.map((line) => line.id));
      const added = answer.lines.filter((line) => !known.has(line.id));
      // Below what was on screen, unless the day turned and all that is new came on top.
      const next = answer.lines.slice(moreFrom.length).find((line) => !known.has(line.id)) ?? added[0];
      afterBatchLoaded(next?.id ?? null, added.length);
    }
    if (answer.today !== today && skewRetriedOn.current !== today) {
      skewRetriedOn.current = today;
      askAgain();
    }
  });

  const { wanted } = state;
  useEffect(() => {
    let isCurrent = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    void askIfBehind()?.then((answer) => {
      if (!isCurrent) return;
      receive(answer, () => {
        timer = setTimeout(() => setAttempt((count) => count + 1), CLOCK_SKEW_MS);
      });
    });
    return () => {
      isCurrent = false;
      clearTimeout(timer);
    };
  }, [landed, wanted, today, attempt]);

  useEffect(() => {
    const onReturn = () => {
      if (!document.hidden) setAttempt((count) => count + 1);
    };
    document.addEventListener("visibilitychange", onReturn);
    return () => document.removeEventListener("visibilitychange", onReturn);
  }, []);

  const showMore = () =>
    setState((now) => ({
      ...now,
      moreFrom: now.list.lines,
      hasFailed: false,
      wanted: now.list.lines.length + TASK_GROUP_PAGE_SIZE,
    }));

  return {
    list: state.list,
    showMore,
    isLoadingMore: state.moreFrom !== null,
    hasFailed: state.hasFailed,
    announcement,
    retryRef: retryRefFor("more"),
  };
}
