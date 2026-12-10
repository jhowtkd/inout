// Manual round: pnpm agent:run meta_ads. Uses the worker's Meta configuration; without a token it
// records the misconfiguration round instead of calling the API.
import { MetaAdsClient } from "@/ads";
import { recordMisconfiguredRun, runMetaAdsRound } from "@/agent";
import { closeSharedDb } from "@/db/client";
import { readMetaConfig } from "./metaConfig";

const agent = process.argv[2];
if (agent !== "meta_ads") {
  console.error("Uso: pnpm agent:run meta_ads");
  process.exit(1);
}

try {
  const config = readMetaConfig();
  if (!config) {
    const run = await recordMisconfiguredRun();
    console.log(`rodada ${run.id}: sem token, falha de configuração registrada`);
  } else {
    const result = await runMetaAdsRound(new MetaAdsClient(config));
    if (result.status === "locked") {
      console.log("rodada em andamento, nada a fazer");
    } else {
      console.log(
        `rodada ${result.run.id}: ${result.run.status} ` +
          `(${result.run.accountsRead} contas lidas, ${result.run.alertsOpened} avisos abertos)`,
      );
    }
  }
} finally {
  await closeSharedDb();
}
