// The Meta credentials live here, in the worker: the web never reads them, and they never reach
// a log, an error, the database or a response (MetaAdsClient builds its errors from codes only).
export const DEFAULT_META_API_VERSION = "v24.0";

export interface MetaConfig {
  accessToken: string;
  apiVersion: string;
}

/** The Meta credentials, or null when no token is configured (the round then records a misconfiguration). */
export function readMetaConfig(env: NodeJS.ProcessEnv = process.env): MetaConfig | null {
  const accessToken = env.META_ACCESS_TOKEN?.trim();
  if (!accessToken) return null;
  return { accessToken, apiVersion: env.META_API_VERSION?.trim() || DEFAULT_META_API_VERSION };
}
