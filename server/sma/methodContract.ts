import { SmaExamEvaluation, SmaExamInteraction, SmaExamPackage, SmaQuestionBlueprint, SmaUnitKnowledgeMaster } from "../../src/smaExamTypes";
import type { SmaSourceBundle } from "./sourceBundle";

export interface SmaMethodManifest {
  id: string;
  name: string;
  version: string;
  supportedInteractionTypes: Array<"chat">;
  cognitiveSkills: string[];
  supportsAdaptiveDifficulty: boolean;
  requiresRubric: boolean;
}

export interface SmaMethodContext {
  master: SmaUnitKnowledgeMaster;
  previousCoverageItemIds?: string[];
  recentMethodIds?: string[];
  recentScenarioKeys?: string[];
  questionBlueprints?: SmaQuestionBlueprint[];
  /** Material original autorizado para redactar casos con el mismo contexto que el laboratorio. */
  sourceBundle?: SmaSourceBundle;
  packageVersion: number;
  examContext?: Pick<SmaExamPackage, "caseTitle" | "caseNarrative">;
}

export interface SmaEligibility {
  eligible: boolean;
  score: number;
  reasons: string[];
}

export interface SmaPreparedMethodResult {
  caseTitle: string;
  caseNarrative: string;
  coverage: SmaExamPackage["coverage"];
  interactions: Array<Omit<SmaExamInteraction, "packageId">>;
  scenarioKeys: string[];
}

export interface SmaPedagogicalMethod {
  manifest: SmaMethodManifest;
  getEligibility(context: SmaMethodContext): SmaEligibility;
  prepare(context: SmaMethodContext, signal?: AbortSignal): Promise<SmaPreparedMethodResult>;
  evaluate(
    context: SmaMethodContext,
    interaction: SmaExamInteraction,
    responseText: string,
    signal?: AbortSignal
  ): Promise<SmaExamEvaluation>;
}
