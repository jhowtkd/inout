// Limit of sign-in attempts, kept in memory: the web runs as a single process, so there is no table. The count
// starts over when the web restarts, and more than one web replica would need a shared table instead.
// Addresses live only in this memory: never write them to the database or to the logs.

import { isIPv4, isIPv6 } from "node:net";

export const LOGIN_LIMIT_WINDOW_MS = 10 * 60 * 1000;
export const LOGIN_LIMIT_PER_CLIENT = 30;
/** High on purpose: the total must not be what keeps the team out. */
export const LOGIN_LIMIT_TOTAL = 600;

export interface LoginLimit {
  /**
   * Takes one attempt, or returns null when the limit is reached. The caller gives the attempt back by calling
   * the returned function; attempts never given back count until the window passes.
   */
  reserve(client: string, now: number): (() => void) | null;
}

export function createLoginLimit(): LoginLimit {
  // Never longer than LOGIN_LIMIT_TOTAL, which is also the memory ceiling
  let attempts: Array<{ client: string; at: number }> = [];
  return {
    // Synchronous on purpose: checking and taking in one step is what makes simultaneous requests count
    reserve(client, now) {
      attempts = attempts.filter((attempt) => now - attempt.at < LOGIN_LIMIT_WINDOW_MS);
      if (attempts.length >= LOGIN_LIMIT_TOTAL) return null;
      if (attempts.filter((attempt) => attempt.client === client).length >= LOGIN_LIMIT_PER_CLIENT) return null;
      const taken = { client, at: now };
      attempts.push(taken);
      return () => {
        attempts = attempts.filter((attempt) => attempt !== taken);
      };
    },
  };
}

/** The limit of this web process. */
export const loginLimit = createLoginLimit();

/** Requests without a valid address share this group. */
const UNKNOWN_CLIENT = "unknown";

/**
 * Who an attempt counts for, from X-Forwarded-For. Only the last value is used: it is the one written by the
 * proxy in front of the web. IPv6 is grouped by /64, the block one connection usually gets.
 */
export function loginClient(forwardedFor: string | null | undefined): string {
  const address = forwardedFor?.split(",").at(-1)?.trim() ?? "";
  if (isIPv4(address)) return address;
  // A zone ("%eth0") only makes sense inside the machine that wrote it
  if (!isIPv6(address) || address.includes("%")) return UNKNOWN_CLIENT;

  const groups = ipv6Groups(address);
  if (groups.slice(0, 5).every((group) => group === 0) && groups[5] === 0xffff) {
    return [groups[6] >> 8, groups[6] & 0xff, groups[7] >> 8, groups[7] & 0xff].join(".");
  }
  return `${groups.slice(0, 4).map((group) => group.toString(16)).join(":")}::/64`;
}

/** The eight 16-bit groups of a valid IPv6 address. */
function ipv6Groups(address: string): number[] {
  // The URL parser normalizes case, leading zeros and the dotted IPv4 ending
  const [head, tail] = new URL(`http://[${address}]`).hostname.slice(1, -1).split("::");
  const parse = (part: string | undefined) => (part ? part.split(":").map((group) => parseInt(group, 16)) : []);
  const start = parse(head);
  const end = parse(tail);
  return [...start, ...Array<number>(8 - start.length - end.length).fill(0), ...end];
}
