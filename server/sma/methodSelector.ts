import { SmaPedagogicalMethod, SmaMethodContext } from "./methodContract";
import { SmaMethodRegistry } from "./methodRegistry";

export interface SmaMethodSelection {
  method: SmaPedagogicalMethod;
  reason: string;
  score: number;
}

export function selectSmaMethod(
  registry: SmaMethodRegistry,
  context: SmaMethodContext,
  allowedMethodIds: string[] = []
): SmaMethodSelection {
  const allowed = new Set(allowedMethodIds);
  const candidates = registry.getEligible(context).filter(candidate => allowed.size === 0 || allowed.has(candidate.method.manifest.id));
  if (candidates.length === 0) {
    throw new Error("SMA no encontró un método compatible con el contenido de esta unidad.");
  }
  const recent = new Set(context.recentMethodIds || []);
  const selected = candidates.find(candidate => !recent.has(candidate.method.manifest.id)) || candidates[0];
  return {
    method: selected.method,
    score: selected.score,
    reason: selected.reasons.join(" ") || "Método compatible con la cobertura de la unidad."
  };
}
