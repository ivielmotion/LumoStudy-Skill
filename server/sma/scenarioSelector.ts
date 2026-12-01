import crypto from "crypto";
import { SmaTransferContext, SmaUnitKnowledgeMaster } from "../../src/smaExamTypes";

function stableIndex(seed: string, size: number): number {
  if (size <= 1) return 0;
  const digest = crypto.createHash("sha256").update(seed).digest();
  return digest.readUInt32BE(0) % size;
}

export function selectTransferContexts(
  master: SmaUnitKnowledgeMaster,
  methodId: string,
  packageVersion: number,
  recentScenarioKeys: string[] = [],
  count = 1
): SmaTransferContext[] {
  if (master.transferContexts.length === 0) throw new Error("El Documento Maestro no contiene contextos para variar los escenarios.");
  const fresh = master.transferContexts.filter(context => !recentScenarioKeys.some(key =>
    key === context.key || key.startsWith(`${context.key}:`)
  ));
  const pool = fresh.length >= Math.min(count, master.transferContexts.length) ? fresh : master.transferContexts;
  const start = stableIndex(`${master.sourceFingerprint}:${methodId}:${packageVersion}`, pool.length);
  const selected: SmaTransferContext[] = [];
  for (let offset = 0; offset < count; offset += 1) {
    const candidate = pool[(start + offset) % pool.length];
    if (!selected.some(item => item.key === candidate.key)) selected.push(candidate);
  }
  return selected;
}
