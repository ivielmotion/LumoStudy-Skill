import crypto from "crypto";
import { getActiveModel, getActiveProvider } from "../knowledge/modelConfig";
import { AIProvider } from "../knowledge/lessonAnalyzer";
import { SmaExamEvaluation, SmaExamInteraction, SmaExamPackage } from "../../src/smaExamTypes";
import { createIntegratedCaseMethod } from "./methods/caseIntegratedMethod";
import { createPairSynthesisMethod } from "./methods/pairSynthesisMethod";
import { SmaMethodContext } from "./methodContract";
import { SmaMethodRegistry } from "./methodRegistry";
import { createSmaExamPlan, SMA_PLANNER_ID } from "./methodPlanner";
import { SMA_EVALUATOR_VERSION, SMA_EXAM_GENERATOR_VERSION } from "./sourceBundle";
import type { SmaSourceBundle } from "./sourceBundle";
import { SmaUnitKnowledgeMaster } from "../../src/smaExamTypes";

export function createSmaRegistry(options: { provider?: AIProvider } = {}): SmaMethodRegistry {
  const registry = new SmaMethodRegistry();
  registry.register(createIntegratedCaseMethod(options));
  registry.register(createPairSynthesisMethod(options));
  return registry;
}

export function prepareSmaExamPackage(
  master: SmaUnitKnowledgeMaster,
  registry: SmaMethodRegistry,
  version: number,
  recentMethodIds: string[] = [],
  recentScenarioKeys: string[] = [],
  signal?: AbortSignal,
  sourceBundle?: SmaSourceBundle,
  previousCoverageItemIds: string[] = []
): Promise<SmaExamPackage> {
  const context: SmaMethodContext = {
    master,
    previousCoverageItemIds,
    recentMethodIds,
    recentScenarioKeys,
    sourceBundle,
    packageVersion: version
  };
  const plan = createSmaExamPlan(registry, context);
  return prepareMethodBlocks(plan, registry, context, signal).then(blocks => {
    const primaryBlock = blocks[0];
    if (!primaryBlock) throw new Error("SMA 1 no produjo un bloque de examen.");
    const id = crypto.randomUUID();
    const interactions = blocks.flatMap(block => block.interactions).map((interaction, index) => ({
      ...interaction,
      id: interaction.id || crypto.randomUUID(),
      packageId: id,
      position: index + 1
    }));
    const generatedAt = new Date().toISOString();
    const firstCase = blocks.find(block => block.caseTitle || block.caseNarrative);
    const coveredItemIds = [...new Set(interactions.flatMap(interaction => interaction.coverageItemIds))];
    return {
      id,
      courseId: master.courseId,
      unitId: master.unitId,
      masterId: master.id,
      masterVersion: master.version,
      methodId: primaryBlock.methodId,
      methodVersion: primaryBlock.methodVersion,
      methodIds: plan.blocks.map(block => block.methodId),
      plan,
      generatorVersion: SMA_EXAM_GENERATOR_VERSION,
      evaluatorVersion: SMA_EVALUATOR_VERSION,
      provider: getActiveProvider(),
      model: getActiveModel(),
      sourceFingerprint: master.sourceFingerprint,
      status: "ready",
      generatedAt,
      updatedAt: generatedAt,
      includedLessonIds: master.includedLessonIds,
      caseTitle: firstCase?.caseTitle || "",
      caseNarrative: firstCase?.caseNarrative || "",
      selectionReason: plan.blocks.map(block => `${block.methodName}: ${block.reason}`).join(" "),
      scenarioKeys: [...new Set(blocks.flatMap(block => block.scenarioKeys))],
      coverage: {
        items: master.concepts.map(concept => ({ id: concept.id, label: concept.name, importance: concept.importance, lessonIds: concept.lessonIds, sourceFragmentIds: concept.sourceFragmentIds })),
        coveredItemIds,
        uncoveredItemIds: master.concepts.map(concept => concept.id).filter(id => !coveredItemIds.includes(id)),
        includedLessonIds: master.includedLessonIds
      },
      interactions,
      version,
      isCurrent: false
    };
  });
}

interface PreparedMethodBlock {
  methodId: string;
  methodVersion: string;
  caseTitle: string;
  caseNarrative: string;
  scenarioKeys: string[];
  generatorId?: string;
  generatorVersion?: string;
  interactions: Array<Omit<SmaExamInteraction, "packageId">>;
}

async function prepareMethodBlocks(
  plan: ReturnType<typeof createSmaExamPlan>,
  registry: SmaMethodRegistry,
  baseContext: SmaMethodContext,
  signal?: AbortSignal
): Promise<PreparedMethodBlock[]> {
  const blocks: PreparedMethodBlock[] = [];
  const usedScenarioKeys = new Set(baseContext.recentScenarioKeys || []);
  for (const block of plan.blocks) {
    const method = registry.get(block.methodId);
    const prepared = await method.prepare({
      ...baseContext,
      questionBlueprints: block.blueprints || [],
      recentScenarioKeys: [...usedScenarioKeys]
    }, signal);
    const interactions = prepared.interactions.map(interaction => ({
      ...interaction,
      methodId: method.manifest.id,
      methodVersion: method.manifest.version
    }));
    blocks.push({
      methodId: method.manifest.id,
      methodVersion: method.manifest.version,
      caseTitle: prepared.caseTitle,
      caseNarrative: prepared.caseNarrative,
      scenarioKeys: prepared.scenarioKeys,
      generatorId: block.generatorId,
      generatorVersion: block.generatorVersion,
      interactions
    });
    prepared.scenarioKeys.forEach(key => usedScenarioKeys.add(key));
  }
  return blocks;
}

export async function evaluateSmaInteraction(
  master: SmaUnitKnowledgeMaster,
  registry: SmaMethodRegistry,
  examPackage: SmaExamPackage,
  interaction: SmaExamInteraction,
  responseText: string,
  signal?: AbortSignal
): Promise<SmaExamEvaluation> {
  const methodId = interaction.methodId || examPackage.methodId;
  const methodVersion = interaction.methodVersion || examPackage.methodVersion;
  if (methodId === SMA_PLANNER_ID) {
    throw new Error("La pregunta SMA no tiene un método de origen guardado.");
  }
  const method = registry.get(methodId);
  if (method.manifest.version !== methodVersion) {
    throw new Error("El método de este examen ya no coincide con su versión guardada.");
  }
  return method.evaluate({
    master,
    packageVersion: examPackage.version,
    examContext: {
      caseTitle: examPackage.caseTitle,
      caseNarrative: examPackage.caseNarrative
    }
  }, interaction, responseText, signal);
}
