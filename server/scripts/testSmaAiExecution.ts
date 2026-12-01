import assert from "node:assert/strict";
import { withSmaAiTimeout } from "../sma/aiExecution";

const start = Date.now();

async function main(): Promise<void> {
  await assert.rejects(
    withSmaAiTimeout(() => new Promise<never>(() => undefined), 25),
    /no respondió dentro del tiempo permitido/
  );
  assert.ok(Date.now() - start < 500, "El límite de espera no se aplicó con rapidez.");
  console.log("OK: una llamada de IA que no responde se cancela y no deja el flujo bloqueado.");
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
