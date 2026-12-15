// Manual round: pnpm agent:run meta_ads. Takes the same path as the schedule: the worker's Nekt
// configuration; without a key it records the misconfiguration round instead of calling the API. Manual
// rounds neither hold the schedule off nor resolve its alerts — only the scheduled round of the slot does that.
import { closeSharedDb } from "@/db/client";
import { runConfiguredRound } from "./round";

const agent = process.argv[2];
if (agent !== "meta_ads") {
  console.error("Uso: pnpm agent:run meta_ads");
  process.exit(1);
}

try {
  const { configured, result } = await runConfiguredRound({ trigger: "manual" });
  if (result.status !== "ran") {
    console.log("rodada em andamento, nada a fazer");
  } else if (!configured) {
    console.log(`rodada ${result.run.id}: sem chave da Nekt, falha de configuração registrada`);
  } else {
    console.log(
      `rodada ${result.run.id}: ${result.run.status} ` +
        `(${result.run.accountsRead} contas consultadas, ${result.run.alertsOpened} avisos abertos)`,
    );
  }
} finally {
  await closeSharedDb();
}
