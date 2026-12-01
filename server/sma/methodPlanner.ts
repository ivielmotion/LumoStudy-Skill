import { SmaExamPlan, SmaMethodPlanBlock } from "../../src/smaExamTypes";
import { SmaMethodContext, SmaPedagogicalMethod } from "./methodContract";
import { SmaMethodRegistry } from "./methodRegistry";
import { createSma1QuestionBlueprints, SMA1_GENERATOR_ID, SMA1_GENERATOR_VERSION, SMA1_METHOD_ID } from "./questionBlueprint";
import { selectSmaMethod } from "./methodSelector";

/**
 * Orquesta los métodos disponibles. No redacta preguntas ni evalúa respuestas:
 * decide qué métodos compatibles participarán en el examen.
 */
export const SMA_PLANNER_ID = "sma_planner";
export const SMA_PLANNER_VERSION = "1.3.0-lab-copy-controlled-repair";

export function createSmaExamPlan(
  registry: SmaMethodRegistry,
  context: SmaMethodContext
): SmaExamPlan {
  const selection = selectSmaMethod(registry, context, [SMA1_METHOD_ID]);
  const blueprints = createSma1QuestionBlueprints(
    context.master,
    context.packageVersion,
    context.recentScenarioKeys,
    context.previousCoverageItemIds
  );

  const plan: SmaExamPlan = {
    plannerId: SMA_PLANNER_ID,
    plannerVersion: SMA_PLANNER_VERSION,
    blocks: [toBlock(selection.method, [selection.reason], 0, blueprints)]
  };
  return plan;
}

function toBlock(method: SmaPedagogicalMethod, reasons: string[], index: number, blueprints: ReturnType<typeof createSma1QuestionBlueprints>): SmaMethodPlanBlock {
  return {
    order: index + 1,
    methodId: method.manifest.id,
    methodVersion: method.manifest.version,
    methodName: method.manifest.name,
    reason: reasons.join(" ") || "Método compatible con el Documento Maestro.",
    generatorId: SMA1_GENERATOR_ID,
    generatorVersion: SMA1_GENERATOR_VERSION,
    blueprints
  };
}
