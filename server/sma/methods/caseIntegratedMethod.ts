import crypto from "crypto";
import { AIProvider, getAIProvider } from "../../knowledge/lessonAnalyzer";
import { SmaExamEvaluation, SmaExamInteraction, SmaQuestionBlueprint, SmaUnitKnowledgeMaster } from "../../../src/smaExamTypes";
import { SmaEligibility, SmaMethodContext, SmaPedagogicalMethod, SmaPreparedMethodResult } from "../methodContract";
import { createSma1QuestionBlueprints, SMA1_METHOD_ID } from "../questionBlueprint";
import { generateOpenCaseQuestions, OpenCaseGenerationResult } from "../openCaseGenerator";
import { evaluateInteractionWithAdaptiveCoverage } from "../adaptiveEvaluationAdapter";

const METHOD_ID = SMA1_METHOD_ID;
const METHOD_VERSION = "6.0.0-lab-copy-controlled-repair";

export interface CaseIntegratedMethodOptions {
  provider?: AIProvider;
}

function blueprintConceptIds(blueprints: SmaQuestionBlueprint[]): string[] {
  return [...new Set(blueprints.flatMap(blueprint => blueprint.targetConceptIds))];
}

function toPrepared(
  raw: OpenCaseGenerationResult,
  master: SmaUnitKnowledgeMaster,
  blueprints: SmaQuestionBlueprint[]
): SmaPreparedMethodResult {
  const blueprintById = new Map(blueprints.map(blueprint => [blueprint.id, blueprint]));
  const interactions = [...raw.interactions]
    .sort((left, right) => Number(left.position) - Number(right.position))
    .map((interaction, index) => {
      const blueprint = blueprintById.get(interaction.blueprintId);
      if (!blueprint) throw new Error("El generador abierto devolvió una pregunta sin ficha de evaluación.");
      const concepts = blueprint.targetConceptIds
        .map(id => master.concepts.find(concept => concept.id === id))
        .filter(Boolean);
      const rubricWeightTotal = interaction.rubric.reduce((sum, criterion) => sum + Number(criterion.weight), 0);
      return {
        id: crypto.randomUUID(),
        position: index + 1,
        interactionType: "chat" as const,
        prompt: interaction.prompt.trim(),
        responseInstruction: "Responde con tus propias palabras y justifica tu decisión con una evidencia del caso.",
        scenarioKey: interaction.scenarioKey,
        methodId: METHOD_ID,
        methodVersion: METHOD_VERSION,
        coverageItemIds: blueprint.targetConceptIds,
        coverageBridgeIds: blueprint.targetBridgeIds,
        requiredLessonIds: [...new Set(concepts.flatMap(concept => concept?.lessonIds || []))],
        sourceFragmentIds: blueprint.sourceFragmentIds,
        rubric: interaction.rubric.map(criterion => ({
          id: String(criterion.id),
          label: String(criterion.label).trim(),
          description: String(criterion.description).trim(),
          weight: Number(criterion.weight) / rubricWeightTotal,
          ...(Array.isArray(criterion.coverageItemIds) ? { coverageItemIds: [...criterion.coverageItemIds] } : {}),
          ...(Array.isArray(criterion.coverageBridgeIds) ? { coverageBridgeIds: [...criterion.coverageBridgeIds] } : {})
        })),
        referenceAnswerOutline: interaction.referenceAnswerOutline.map(value => String(value).trim()).filter(Boolean)
      };
    });
  const coveredItemIds = [...new Set(interactions.flatMap(interaction => interaction.coverageItemIds))];
  return {
    caseTitle: "",
    caseNarrative: "",
    scenarioKeys: [...new Set(blueprints.map(blueprint => blueprint.transferContextKey))],
    coverage: {
      items: master.concepts.map(concept => ({
        id: concept.id,
        label: concept.name,
        importance: concept.importance,
        lessonIds: concept.lessonIds,
        sourceFragmentIds: concept.sourceFragmentIds
      })),
      coveredItemIds,
      uncoveredItemIds: master.concepts.map(concept => concept.id).filter(id => !coveredItemIds.includes(id)),
      includedLessonIds: master.includedLessonIds
    },
    interactions
  };
}

function evaluationInstruction(): string {
  return `Eres el evaluador estricto del Método del Caso Integrado de SMA. Usa solo el Documento Maestro, la situación, la rúbrica privada y la respuesta. Evalúa si la persona tomó una decisión coherente con los conocimientos y la justificó con evidencia del caso. No premies palabras sueltas, longitud, tono ni sentido común genérico. La respuesta puede usar palabras distintas si demuestra la relación correcta entre los conocimientos. Comprueba por separado cada criterio y señala la evidencia concreta que lo demuestra o el vacío que queda.`;
}

export function createIntegratedCaseMethod(options: CaseIntegratedMethodOptions = {}): SmaPedagogicalMethod {
  const getProvider = () => options.provider || getAIProvider();
  return {
    manifest: {
      id: METHOD_ID,
      name: "Método del Caso Integrado",
      version: METHOD_VERSION,
      supportedInteractionTypes: ["chat"],
      cognitiveSkills: ["analizar", "integrar", "decidir", "justificar", "transferir"],
      supportsAdaptiveDifficulty: true,
      requiresRubric: true
    },

    getEligibility(context: SmaMethodContext): SmaEligibility {
      const compatible = context.master.concepts.length > 0 && context.master.transferContexts.length > 0;
      return {
        eligible: compatible,
        score: context.master.bridges.length > 0 ? 100 : 85,
        reasons: ["El Documento Maestro permite construir casos abiertos, independientes y aplicados."]
      };
    },

    async prepare(context: SmaMethodContext, signal?: AbortSignal): Promise<SmaPreparedMethodResult> {
      const blueprints = context.questionBlueprints?.length
        ? context.questionBlueprints
        : createSma1QuestionBlueprints(context.master, context.packageVersion, context.recentScenarioKeys);
      const generated = await generateOpenCaseQuestions(context.master, blueprints, {
        provider: getProvider(),
        signal,
        sourceBundle: context.sourceBundle
      });
      return toPrepared(generated, context.master, blueprints);
    },

    async evaluate(context: SmaMethodContext, interaction: SmaExamInteraction, responseText: string, signal?: AbortSignal): Promise<SmaExamEvaluation> {
      return evaluateInteractionWithAdaptiveCoverage({
        master: context.master,
        interaction,
        responseText,
        provider: getProvider(),
        methodName: "Método del Caso Integrado",
        evaluatorInstruction: evaluationInstruction(),
        signal
      });
    }
  };
}
