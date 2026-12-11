// Manual round: pnpm agent:run meta_ads. Uses the worker's Meta configuration; without a token it
// records the misconfiguration round instead of calling the API. Manual rounds neither hold the
// schedule off nor resolve its alerts — only the scheduled round of the slot does that.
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
    const outcome = await recordMisconfiguredRun(new Date(), { trigger: "manual" });
    if (outcome.status === "ran") {
      console.log(`rodada ${outcome.run.id}: sem token, falha de configuração registrada`);
    } else {
      console.log("rodada em andamento, nada a fazer");
    }
  } else {
    const result = await runMetaAdsRound(new MetaAdsClient(config), new Date(), { trigger: "manual" });
    if (result.status !== "ran") {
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
