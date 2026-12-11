import { NektAdsClient, type AdsPlatformClient } from "@/ads";
import { recordMisconfiguredRun, runMetaAdsRound, type RoundOptions, type RoundResult } from "@/agent";
import { readNektConfig, type NektConfig } from "./nektConfig";

export interface ConfiguredRoundDeps {
  /** Builds the platform client; tests inject a stub or a Nekt client with `fetch` simulated. */
  buildClient?: (config: NektConfig) => AdsPlatformClient;
  env?: NodeJS.Dict<string>;
  now?: Date;
}

/**
 * The one way a round starts, for the schedule and for `pnpm agent:run meta_ads` alike: read the Nekt
 * configuration; with a key, run the round on a Nekt client; without one, call nothing and record the
 * configuration failure (a single global `collection_failed`). The worker stays alive either way.
 */
export async function runConfiguredRound(
  options: RoundOptions,
  deps: ConfiguredRoundDeps = {},
): Promise<{ configured: boolean; result: RoundResult }> {
  const now = deps.now ?? new Date();
  const config = readNektConfig(deps.env);
  if (!config) return { configured: false, result: await recordMisconfiguredRun(now, options) };
  const client = deps.buildClient ? deps.buildClient(config) : new NektAdsClient(config);
  return { configured: true, result: await runMetaAdsRound(client, now, options) };
}
