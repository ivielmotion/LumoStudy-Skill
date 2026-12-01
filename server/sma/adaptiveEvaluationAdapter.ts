import { AIProvider, getAIProvider } from "../knowledge/lessonAnalyzer";
import { getActiveModel } from "../knowledge/modelConfig";
import {
  SmaExamEvaluation,
  SmaExamInteraction,
  SmaUnitKnowledgeMaster
} from "../../src/smaExamTypes";
import {
  AdaptiveJudgeResult,
  AdaptiveQuestionContract,
  createAdaptiveCoverageState,
  evaluateAdaptiveAnswer,
  toAdaptiveQuestionContract
} from "./adaptiveCoverageEvaluator";
import type { AdaptiveCriterionJudgment, AdaptiveCriterionStatus } from "./adaptiveCoverageTypes";
import { SMA_EVALUATOR_VERSION } from "./sourceBundle";
import {
  diagnoseSmaEvaluationFailure,
  SmaEvaluationDiagnosticError
} from "./evaluationDiagnostics";

export interface AdaptiveEvaluationAdapterInput {
  master: SmaUnitKnowledgeMaster;
  interaction: SmaExamInteraction;
  responseText: string;
  provider?: AIProvider;
  methodName: string;
  evaluatorInstruction: string;
  additionalContext?: string[];
  signal?: AbortSignal;
}

function cleanJson(raw: string): string {
  const trimmed = raw.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();
  const start = trimmed.indexOf("{");
  const end = trimmed.lastIndexOf("}");
  return start >= 0 && end > start && (start > 0 || end < trimmed.length - 1)
    ? trimmed.slice(start, end + 1)
    : trimmed;
}

export function judgeTextDeniesCoverageGap(value: string): boolean {
  const normalized = value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  return /\b(?:ninguna\s+brecha|sin\s+brechas?|no\s+(?:hay|quedan)\s+(?:brechas?|vacios?)|no\s+se\s+(?:observan|detectan|identifican)\s+(?:brechas?|vacios?))\b/.test(normalized);
}

function bridgeIdsForInteraction(master: SmaUnitKnowledgeMaster, interaction: SmaExamInteraction): string[] {
  if (interaction.coverageBridgeIds?.length) return [...new Set(interaction.coverageBridgeIds)];
  const itemIds = new Set(interaction.coverageItemIds);
  return master.bridges
    .filter(bridge => itemIds.has(bridge.conceptAId) && itemIds.has(bridge.conceptBId))
    .map(bridge => bridge.id);
}

export function questionContract(master: SmaUnitKnowledgeMaster, interaction: SmaExamInteraction): AdaptiveQuestionContract {
  const bridgeIds = bridgeIdsForInteraction(master, interaction);
  const criterionCoverageItemIds = Object.fromEntries(
    interaction.rubric.map(criterion => [
      criterion.id,
      Array.isArray(criterion.coverageItemIds) ? criterion.coverageItemIds : interaction.coverageItemIds
    ])
  );
  const criterionCoverageBridgeIds = Object.fromEntries(
    interaction.rubric.map(criterion => [
      criterion.id,
      Array.isArray(criterion.coverageBridgeIds) ? criterion.coverageBridgeIds : bridgeIds
    ])
  );
  return toAdaptiveQuestionContract(interaction, {
    criterionCoverageItemIds,
    requiredCoverageBridgeIds: bridgeIds,
    criterionCoverageBridgeIds
  });
}

const LARGE_INTEGRATION_CRITERIA_THRESHOLD = 8;
const LARGE_INTEGRATION_ITEM_THRESHOLD = 8;

function isLargeIntegrationQuestion(question: AdaptiveQuestionContract): boolean {
  return question.criteria.length > LARGE_INTEGRATION_CRITERIA_THRESHOLD
    || question.coverageItemIds.length > LARGE_INTEGRATION_ITEM_THRESHOLD
    || (question.coverageBridgeIds || []).length > 3;
}

/**
 * Reduce solo el contrato que se envía al evaluador. La pregunta y la
 * cobertura persistida conservan todos sus objetivos originales.
 */
function compactIntegrationQuestion(question: AdaptiveQuestionContract): AdaptiveQuestionContract {
  return {
    ...question,
    criteria: [{
      id: "integration-coverage",
      label: "Cobertura integradora",
      description: "Indica qué conocimientos y conexiones demuestra realmente la respuesta dentro del caso completo.",
      weight: 1,
      coverageItemIds: [...question.coverageItemIds],
      coverageBridgeIds: [...(question.coverageBridgeIds || [])]
    }]
  };
}

function expandIntegrationJudgeResult(
  question: AdaptiveQuestionContract,
  compactResult: AdaptiveJudgeResult
): AdaptiveJudgeResult {
  const aggregate = compactResult.criteria[0];
  if (!aggregate) return compactResult;

  const demonstratedItems = new Set(question.coverageItemIds.filter(id =>
    aggregate.demonstratedCoverageItemIds?.includes(id)
  ));
  const demonstratedBridges = new Set((question.coverageBridgeIds || []).filter(id =>
    aggregate.demonstratedCoverageBridgeIds?.includes(id)
  ));
  const expandStatus = (criterion: AdaptiveQuestionContract["criteria"][number]): AdaptiveCriterionStatus => {
    if (aggregate.status === "not_evaluable") return "not_evaluable";
    const allItemsDemonstrated = criterion.coverageItemIds.every(id => demonstratedItems.has(id));
    const allBridgesDemonstrated = (criterion.coverageBridgeIds || []).every(id => demonstratedBridges.has(id));
    if (allItemsDemonstrated && allBridgesDemonstrated) return "demonstrated";
    if (aggregate.status === "demonstrated" || aggregate.status === "partial") return "partial";
    if (criterion.coverageItemIds.some(id => demonstratedItems.has(id))
      || (criterion.coverageBridgeIds || []).some(id => demonstratedBridges.has(id))) {
      return "partial";
    }
    return aggregate.status;
  };

  const criteria: AdaptiveCriterionJudgment[] = question.criteria.map(criterion => ({
    criterionId: criterion.id,
    status: expandStatus(criterion),
    evidence: aggregate.evidence,
    feedback: aggregate.feedback,
    demonstratedCoverageItemIds: question.coverageItemIds.filter(id => demonstratedItems.has(id)),
    demonstratedCoverageBridgeIds: (question.coverageBridgeIds || []).filter(id => demonstratedBridges.has(id))
  }));
  return { ...compactResult, criteria };
}

function evaluationSchema(question: AdaptiveQuestionContract) {
  const criterionIds = question.criteria.map(criterion => criterion.id);
  const itemIds = question.coverageItemIds;
  const bridgeIds = question.coverageBridgeIds || [];
  return {
    type: "object",
    properties: {
      criteria: {
        type: "array",
        minItems: criterionIds.length,
        maxItems: criterionIds.length,
        items: {
          type: "object",
          properties: {
            criterionId: { type: "string", enum: criterionIds },
            status: { type: "string", enum: ["demonstrated", "partial", "not_demonstrated", "not_evaluable"] },
            evidence: { type: "string", minLength: 1 },
            feedback: { type: "string" },
            demonstratedCoverageItemIds: { type: "array", items: { type: "string", enum: itemIds } },
            demonstratedCoverageBridgeIds: { type: "array", items: { type: "string", enum: bridgeIds } }
          },
          required: ["criterionId", "status", "evidence", "demonstratedCoverageItemIds", "demonstratedCoverageBridgeIds"]
        }
      },
      feedback: { type: "string", minLength: 1 },
      strengths: { type: "string", minLength: 1 },
      gaps: { type: "string", minLength: 1 }
    },
    required: ["criteria", "feedback", "strengths", "gaps"]
  };
}

function adaptiveInstruction(base: string, compactIntegration: boolean): string {
  return `${base}

FORMATO OBLIGATORIO DE EVALUACIÓN:
- Devuelve exactamente un objeto criteria por cada criterio de la rúbrica, sin omitir ni inventar IDs.${compactIntegration ? `
- Esta es una evaluación integradora compacta: devuelve un único criterio con ID "integration-coverage" y enumera únicamente los IDs de conceptos y conexiones que la respuesta demuestra realmente.` : ""}
- status solo puede ser demonstrated, partial, not_demonstrated o not_evaluable.
- demonstratedCoverageItemIds y demonstratedCoverageBridgeIds deben contener únicamente los objetivos que la respuesta demuestra realmente, no todos los objetivos que fueron preguntados.
- Una respuesta parcial no es una respuesta incorrecta: partial significa que hay evidencia válida pero incompleta; not_demonstrated significa ausencia o contradicción del criterio.
- not_evaluable se usa solo cuando la respuesta es demasiado ambigua para interpretarla y requiere aclaración.
- No apruebes por una letra, palabra clave, longitud, tono o sentido común. Acepta una redacción diferente si conserva la relación conceptual correcta.
- Usa solo el Documento Maestro, la pregunta, las opciones, la rúbrica y la respuesta. No agregues conocimientos externos como si fueran evidencia de la unidad.
- Responde con esta estructura exacta usando los IDs reales de la rúbrica: {"criteria":[{"criterionId":"ID_REAL","status":"partial","evidence":"evidencia concreta","feedback":"comentario breve","demonstratedCoverageItemIds":[],"demonstratedCoverageBridgeIds":[]}],"feedback":"comentario general","strengths":"fortalezas","gaps":"faltantes"}.
- No escribas explicaciones antes o después del objeto JSON, no uses listas Markdown y no agregues campos distintos.
- Devuelve únicamente JSON válido.`;
}

function parseJudgeResponse(raw: string, question: AdaptiveQuestionContract): AdaptiveJudgeResult {
  let parsed: any;
  try {
    parsed = JSON.parse(cleanJson(raw));
  } catch {
    throw new Error("El evaluador de SMA no devolvió JSON válido.");
  }
  if (!Array.isArray(parsed?.criteria)) throw new Error("El evaluador de SMA no devolvió criterios.");
  let coverageDowngraded = false;
  const criteria = parsed.criteria.map((criterion: any) => {
    const definition = question.criteria.find(item => item.id === String(criterion.criterionId || ""));
    const demonstratedItems = Array.isArray(criterion.demonstratedCoverageItemIds)
      ? criterion.demonstratedCoverageItemIds.map(String)
      : [];
    const demonstratedBridges = Array.isArray(criterion.demonstratedCoverageBridgeIds)
      ? criterion.demonstratedCoverageBridgeIds.map(String)
      : [];
    let status = criterion.status;
    if (status === "demonstrated" && definition) {
      const missingItem = definition.coverageItemIds.some(id => !demonstratedItems.includes(id));
      const missingBridge = (definition.coverageBridgeIds || []).some(id => !demonstratedBridges.includes(id));
      if (missingItem || missingBridge) {
        status = "partial";
        coverageDowngraded = true;
      }
    }
    return {
      criterionId: String(criterion.criterionId || ""),
      status,
      evidence: String(criterion.evidence || "").trim(),
      feedback: String(criterion.feedback || "").trim() || undefined,
      demonstratedCoverageItemIds: demonstratedItems,
      demonstratedCoverageBridgeIds: demonstratedBridges
    };
  });
  const rawFeedback = String(parsed.feedback || "").trim();
  const rawGaps = String(parsed.gaps || "").trim();
  const deniesGaps = judgeTextDeniesCoverageGap(rawGaps);
  return {
    criteria,
    feedback: coverageDowngraded && !/\b(?:falta|pendiente|incomplet)/i.test(rawFeedback)
      ? `${rawFeedback} Aún falta demostrar la conexión completa entre los conocimientos evaluados.`.trim()
      : rawFeedback,
    strengths: String(parsed.strengths || "").trim(),
    gaps: coverageDowngraded && (!rawGaps || deniesGaps)
      ? "La respuesta demuestra parte del conocimiento, pero no la relación completa exigida."
      : rawGaps
  };
}

export async function evaluateInteractionWithAdaptiveCoverage(
  input: AdaptiveEvaluationAdapterInput
): Promise<SmaExamEvaluation> {
  const provider = input.provider || getAIProvider();
  const question = questionContract(input.master, input.interaction);
  const compactIntegration = isLargeIntegrationQuestion(question);
  const evaluationQuestion = compactIntegration ? compactIntegrationQuestion(question) : question;
  const concepts = input.interaction.coverageItemIds
    .map(id => input.master.concepts.find(concept => concept.id === id))
    .filter(Boolean)
    .map(concept => compactIntegration && concept
      ? {
        id: concept.id,
        name: concept.name,
        definition: concept.definition,
        application: concept.application
      }
      : concept);
  const bridges = input.master.bridges.filter(bridge => (question.coverageBridgeIds || []).includes(bridge.id));
  const prompt = [
    `MÉTODO: ${input.methodName}`,
    `UNIDAD: ${input.master.unitId}`,
    `TÍTULO: ${input.interaction.title || ""}`,
    `SITUACIÓN: ${input.interaction.stimulus || ""}`,
    ...(input.interaction.choices?.length ? [`OPCIONES VISIBLES: ${JSON.stringify(input.interaction.choices)}`] : []),
    ...(input.interaction.correctChoiceId ? [`OPCIÓN CORRECTA (PRIVADA): ${input.interaction.correctChoiceId}`] : []),
    `PREGUNTA: ${input.interaction.prompt}`,
    `CONCEPTOS OBJETIVO: ${JSON.stringify(concepts)}`,
    `PUENTES OBJETIVO: ${JSON.stringify(compactIntegration ? bridges.map(bridge => ({
      id: bridge.id,
      conceptAId: bridge.conceptAId,
      conceptBId: bridge.conceptBId,
      description: bridge.description
    })) : bridges)}`,
    `RÚBRICA DE LA UNIDAD: ${JSON.stringify(input.master.rubric)}`,
    `RÚBRICA ESPECÍFICA: ${JSON.stringify(evaluationQuestion.criteria)}`,
    `REFERENCIA PRIVADA: ${JSON.stringify(input.interaction.referenceAnswerOutline)}`,
    ...(input.additionalContext || []),
    `RESPUESTA DEL ESTUDIANTE: ${input.responseText}`
  ].join("\n\n");
  const judge = {
    assess: async ({ question: requestedQuestion, responseText }: { question: AdaptiveQuestionContract; responseText: string }): Promise<AdaptiveJudgeResult> => {
      try {
        const response = await provider.analyze(
          prompt.replace(input.responseText, responseText),
            adaptiveInstruction(input.evaluatorInstruction, compactIntegration),
            evaluationSchema(evaluationQuestion),
            input.signal,
            { maxTokens: 1800, temperature: 0, responseFormat: false }
          );
        const parsed = parseJudgeResponse(response, evaluationQuestion);
        return compactIntegration
          ? expandIntegrationJudgeResult(requestedQuestion, parsed)
          : parsed;
      } catch (error) {
        const diagnostic = diagnoseSmaEvaluationFailure(error);
        throw new SmaEvaluationDiagnosticError(diagnostic);
      }
    }
  };
  const result = await evaluateAdaptiveAnswer({
    question,
    responseText: input.responseText,
    state: createAdaptiveCoverageState(question.coverageItemIds, question.coverageBridgeIds),
    availableQuestions: []
  }, judge);
  if (result.nextAction === "evaluation_error") {
    throw new Error(result.reason);
  }
  return {
    verdict: result.verdict,
    score: result.score,
    strengths: result.strengths,
    gaps: result.gaps,
    feedback: result.feedback,
    evaluatedCoverageItemIds: result.state.demonstratedCoverageItemIds,
    evaluatorVersion: SMA_EVALUATOR_VERSION,
    model: getActiveModel(),
    sourceFragmentIds: input.interaction.sourceFragmentIds,
    evaluatedAt: new Date().toISOString(),
    criterionEvaluations: result.criteria,
    adaptiveNextAction: result.nextAction,
    nextTargetCoverageItemIds: result.nextTargetCoverageItemIds,
    nextTargetCoverageBridgeIds: result.nextTargetCoverageBridgeIds,
    nextInteractionId: result.nextQuestionId
  };
}
