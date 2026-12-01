import { SmaDecisionBlueprint, SmaQuestionBlueprint, SmaRubricCriterion, SmaUnitKnowledgeMaster } from "../../../src/smaExamTypes";

export interface SmaMilIdeaDigest {
  blueprintId: string;
  targetConceptIds: string[];
  targetBridgeIds: string[];
  coreIdea: string;
  commonConfusion: string;
  correctPrinciple: string;
  transferContextKey: string;
  transferContextLabel: string;
  transferContextDescription: string;
  sourceFragmentIds: string[];
  decisionBlueprint: SmaDecisionBlueprint;
}

export interface SmaMilRawInteraction {
  blueprintId: string;
  position: number;
  title: string;
  stimulus: string;
  scenarioKey: string;
  choices: Array<{
    id: string;
    label: string;
    text: string;
  }>;
  choiceActions?: Array<{
    id: string;
    actions: string[];
  }>;
  correctChoiceId: string;
  prompt: string;
  conceptIds: string[];
  rubric: SmaRubricCriterion[];
  referenceAnswerOutline: string[];
}

export interface SmaMilGenerationResult {
  interactions: SmaMilRawInteraction[];
}

export interface SmaMilGenerationOptions {
  provider?: {
    analyze(textContent: string, systemInstruction: string, schema: any, signal?: AbortSignal): Promise<string>;
  };
  signal?: AbortSignal;
}

export interface SmaMilGenerationInput {
  master: Pick<SmaUnitKnowledgeMaster, "unitId" | "rubric"> & {
    concepts: Array<Pick<SmaUnitKnowledgeMaster["concepts"][number], "id" | "name" | "definition" | "application" | "lessonIds">>;
    bridges: Array<Pick<SmaUnitKnowledgeMaster["bridges"][number], "id" | "description" | "conceptAId" | "conceptBId" | "lessonIds">>;
    antipatterns: Array<Pick<SmaUnitKnowledgeMaster["antipatterns"][number], "id" | "erroneousBelief" | "technicalReality" | "evaluationUse" | "conceptIds">>;
  };
  blueprints: SmaQuestionBlueprint[];
  digests: SmaMilIdeaDigest[];
}
