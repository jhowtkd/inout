"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { WorkspaceTask } from "@/data/types";

/** Row stays in place while the circle, stroke and title animate; then List removes it. */
export const COMPLETION_HOLD_MS = 320;
/** Whole completion moment in the prototype (520 ms): hold plus the List exit/reflow. */
export const COMPLETION_TOTAL_MS = 520;
/** Blue flash of a task created by the agent (600 ms in the prototype). */
export const AGENT_ENTRY_MS = 600;

export const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";

/** True when the person asked the system to reduce motion; false on the server and in old engines. */
export function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia(REDUCED_MOTION_QUERY).matches
  );
}

/** A completed task kept on screen until its completion animation ends. */
export interface LingeringCompletion {
  /** Group the row belonged to when the person clicked, so it leaves from the same place. */
  group: string;
  /** Task snapshot in its final done state. */
  task: WorkspaceTask;
  /** Position inside the group before the completion, so the row never jumps. */
  index: number;
}

/**
 * Holds a completed row in its original group for the length of the in-place animation (circle, stroke,
 * title). Once released, the row leaves the List and the animatedLayout moves the rows below up.
 */
export function useCompletionLinger() {
  const [lingering, setLingering] = useState<ReadonlyMap<string, LingeringCompletion>>(() => new Map());
  const timersRef = useRef(new Map<string, number>());

  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      for (const timer of timers.values()) window.clearTimeout(timer);
      timers.clear();
    };
  }, []);

  const hold = useCallback((group: string, task: WorkspaceTask, index: number) => {
    const snapshot: WorkspaceTask = { ...task, status: "done", derivedStatus: null };
    setLingering((current) => {
      const next = new Map(current);
      next.set(task.id, { group, task: snapshot, index });
      return next;
    });
    const previous = timersRef.current.get(task.id);
    if (previous !== undefined) window.clearTimeout(previous);
    const timer = window.setTimeout(() => {
      timersRef.current.delete(task.id);
      setLingering((current) => {
        if (!current.has(task.id)) return current;
        const next = new Map(current);
        next.delete(task.id);
        return next;
      });
    }, COMPLETION_HOLD_MS);
    timersRef.current.set(task.id, timer);
  }, []);

  const cancel = useCallback((taskId: string) => {
    const timer = timersRef.current.get(taskId);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      timersRef.current.delete(taskId);
    }
    setLingering((current) => {
      if (!current.has(taskId)) return current;
      const next = new Map(current);
      next.delete(taskId);
      return next;
    });
  }, []);

  return { lingering, hold, cancel };
}

/** Puts the held rows back into their group at the position they occupied. */
export function pinLingering(
  rows: readonly WorkspaceTask[],
  pinned: readonly LingeringCompletion[] | undefined,
): WorkspaceTask[] {
  if (!pinned || pinned.length === 0) return [...rows];
  const next = [...rows];
  for (const entry of pinned) {
    next.splice(Math.min(entry.index, next.length), 0, entry.task);
  }
  return next;
}

interface AgentEntryState {
  resetKey: string;
  seen: ReadonlySet<string>;
  entering: ReadonlySet<string>;
}

/**
 * Tracks task ids already shown so a task created by the agent after the first render gets the blue
 * flash once (600 ms). A filter change resets the baseline without flashing the new result set.
 */
export function useAgentEntryIds(tasks: readonly WorkspaceTask[], resetKey: string): ReadonlySet<string> {
  const [state, setState] = useState<AgentEntryState>(() => ({
    resetKey,
    seen: new Set(tasks.map((task) => task.id)),
    entering: new Set<string>(),
  }));
  const timersRef = useRef(new Map<string, number>());

  let current = state;
  if (resetKey !== state.resetKey) {
    current = { resetKey, seen: new Set(tasks.map((task) => task.id)), entering: new Set<string>() };
    setState(current);
  } else if (tasks.some((task) => !state.seen.has(task.id))) {
    const seen = new Set(state.seen);
    const entering = new Set(state.entering);
    const canAnimate = !prefersReducedMotion();
    for (const task of tasks) {
      if (seen.has(task.id)) continue;
      seen.add(task.id);
      if (canAnimate && task.source === "agent") entering.add(task.id);
    }
    current = { resetKey, seen, entering };
    setState(current);
  }

  useEffect(() => {
    const timers = timersRef.current;
    for (const [id, timer] of timers) {
      if (!current.entering.has(id)) {
        window.clearTimeout(timer);
        timers.delete(id);
      }
    }
    for (const id of current.entering) {
      if (timers.has(id)) continue;
      const timer = window.setTimeout(() => {
        timers.delete(id);
        setState((prev) => {
          if (!prev.entering.has(id)) return prev;
          const entering = new Set(prev.entering);
          entering.delete(id);
          return { ...prev, entering };
        });
      }, AGENT_ENTRY_MS);
      timers.set(id, timer);
    }
  }, [current]);

  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      for (const timer of timers.values()) window.clearTimeout(timer);
      timers.clear();
    };
  }, []);

  return current.entering;
}
