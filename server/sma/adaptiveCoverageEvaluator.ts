import type { SmaExamInteraction } from "../../src/smaExamTypes";
import {
  AdaptiveAnswerJudge,
  AdaptiveCoveragePolicy,
  AdaptiveCoverageState,
  AdaptiveCriterionDefinition,
  AdaptiveCriterionJudgment,
  AdaptiveCriterionStatus,
  AdaptiveEvaluationResult,
  AdaptiveJudgeResult,
  AdaptiveQuestionContract,
  AdaptiveNextAction,
  DEFAULT_ADAPTIVE_COVERAGE_POLICY,
  EvaluateAdaptiveAnswerInput,
  SMA_ADAPTIVE_COVERAGE_VERSION
} from "./adaptiveCoverageTypes";
import { SmaEvaluationDiagnosticError } from "./evaluationDiagnostics";

export type {
  AdaptiveAnswerJudge,
  AdaptiveCoveragePolicy,
  AdaptiveCoverageState,
  AdaptiveCriterionDefinition,
  AdaptiveCriterionJudgment,
  AdaptiveEvaluationResult,
  AdaptiveJudgeRequest,
  AdaptiveJudgeResult,
  AdaptiveQuestionContract,
  AdaptiveCriterionStatus,
  AdaptiveNextAction,
  AdaptiveVerdict,
  EvaluateAdaptiveAnswerInput
} from "./adaptiveCoverageTypes";

/**
 * Núcleo de decisión del SMA de cobertura adaptativa.
 *
 * Este módulo no llama a Gemini/OpenRouter, no escribe en Supabase y no conoce
 * la interfaz. Recibe el resultado estructurado de un evaluador externo y
 * decide qué evidencia queda demostrada y cuál debe comprobarse después.
 */

function unique(values: string[]): string[] {
  return [...new Set(values.map(value => value.trim()).filter(Boolean))];
}

function intersection(left: string[], right: string[]): string[] {
  const rightSet = new Set(right);
  return unique(left.filter(value => rightSet.has(value)));
}

function difference(left: string[], right: string[]): string[] {
  const rightSet = new Set(right);
  return unique(left.filter(value => !rightSet.has(value)));
}

function add(values: string[], additions: string[]): string[] {
  return unique([...values, ...additions]);
}

function remove(values: string[], removals: string[]): string[] {
  return difference(values, removals);
}

function cloneState(state: AdaptiveCoverageState): AdaptiveCoverageState {
  return {
    ...state,
    requiredCoverageItemIds: [...state.requiredCoverageItemIds],
    requiredCoverageBridgeIds: [...state.requiredCoverageBridgeIds],
    demonstratedCoverageItemIds: [...state.demonstratedCoverageItemIds],
    demonstratedCoverageBridgeIds: [...state.demonstratedCoverageBridgeIds],
    unresolvedCoverageItemIds: [...state.unresolvedCoverageItemIds],
    unresolvedCoverageBridgeIds: [...state.unresolvedCoverageBridgeIds],
    atRiskCoverageItemIds: [...state.atRiskCoverageItemIds],
    atRiskCoverageBridgeIds: [...state.atRiskCoverageBridgeIds],
    answeredQuestionIds: [...state.answeredQuestionIds],
    criterionStatuses: { ...state.criterionStatuses },
    followUpsByTargetId: { ...state.followUpsByTargetId },
    policy: { ...state.policy }
  };
}

export function createAdaptiveCoverageState(
  requiredCoverageItemIds: string[],
  requiredCoverageBridgeIds: string[] = [],
  policy: AdaptiveCoveragePolicy = DEFAULT_ADAPTIVE_COVERAGE_POLICY
): AdaptiveCoverageState {
  if (policy.maxTotalQuestions < 1 || policy.maxFollowUpsPerTarget < 1) {
    throw new Error("La política adaptativa debe permitir al menos una pregunta y un seguimiento.");
  }
  return {
    requiredCoverageItemIds: unique(requiredCoverageItemIds),
    requiredCoverageBridgeIds: unique(requiredCoverageBridgeIds),
    demonstratedCoverageItemIds: [],
    demonstratedCoverageBridgeIds: [],
    unresolvedCoverageItemIds: unique(requiredCoverageItemIds),
    unresolvedCoverageBridgeIds: unique(requiredCoverageBridgeIds),
    atRiskCoverageItemIds: [],
    atRiskCoverageBridgeIds: [],
    answeredQuestionIds: [],
    criterionStatuses: {},
    followUpsByTargetId: {},
    questionCount: 0,
    policy: { ...policy }
  };
}

export function toAdaptiveQuestionContract(
  interaction: SmaExamInteraction,
  options: {
    criterionCoverageItemIds?: Record<string, string[]>;
    criterionCoverageBridgeIds?: Record<string, string[]>;
    requiredCoverageBridgeIds?: string[];
  } = {}
): AdaptiveQuestionContract {
  const fallbackItemIds = unique(interaction.coverageItemIds);
  const criteria = interaction.rubric.map(criterion => ({
    id: criterion.id,
    label: criterion.label,
    description: criterion.description,
    weight: criterion.weight,
    coverageItemIds: unique(options.criterionCoverageItemIds?.[criterion.id] ?? fallbackItemIds),
    coverageBridgeIds: unique(options.criterionCoverageBridgeIds?.[criterion.id] ?? []),
    critical: criterion.id.toLowerCase().includes("choice") || criterion.id.toLowerCase().includes("eleccion")
  }));
  return {
    id: interaction.id,
    prompt: interaction.prompt,
    coverageItemIds: fallbackItemIds,
    coverageBridgeIds: unique(options.requiredCoverageBridgeIds || []),
    criteria,
    scenarioKey: interaction.scenarioKey,
    format: interaction.choices?.length ? "choice" : "open",
    requiresJustification: Boolean(interaction.responseInstruction || interaction.rubric.length > 1)
  };
}

function validateQuestion(question: AdaptiveQuestionContract): string[] {
  const errors: string[] = [];
  if (!question.id.trim()) errors.push("La pregunta no tiene identificador.");
  if (!question.prompt.trim()) errors.push("La pregunta no tiene texto.");
  if (question.criteria.length === 0) errors.push("La pregunta no tiene rúbrica.");
  const ids = question.criteria.map(criterion => criterion.id.trim()).filter(Boolean);
  if (new Set(ids).size !== ids.length) errors.push("La rúbrica tiene criterios repetidos.");
  for (const criterion of question.criteria) {
    if (!criterion.id.trim()) errors.push("La rúbrica tiene un criterio sin identificador.");
    if (!criterion.coverageItemIds.length && !criterion.coverageBridgeIds?.length) {
      errors.push(`El criterio '${criterion.id}' no tiene cobertura asociada.`);
    }
    if (!Number.isFinite(criterion.weight) || criterion.weight < 0) {
      errors.push(`El peso del criterio '${criterion.id}' no es válido.`);
    }
  }
  return errors;
}

function validateJudgeResult(question: AdaptiveQuestionContract, result: AdaptiveJudgeResult): string[] {
  if (!result || !Array.isArray(result.criteria)) return ["El evaluador no devolvió criterios."];
  const expected = new Set(question.criteria.map(criterion => criterion.id));
  const allowedItems = new Set(question.coverageItemIds);
  const allowedBridges = new Set(question.coverageBridgeIds || []);
  const received = result.criteria.map(criterion => criterion.criterionId);
  const errors: string[] = [];
  if (new Set(received).size !== received.length) errors.push("El evaluador repitió un criterio.");
  if (received.length !== expected.size || received.some(id => !expected.has(id))) {
    errors.push("El evaluador no devolvió exactamente todos los criterios de la rúbrica.");
  }
  for (const criterion of result.criteria) {
    if (!["demonstrated", "partial", "not_demonstrated", "not_evaluable"].includes(criterion.status)) {
      errors.push(`Estado inválido para el criterio '${criterion.criterionId}'.`);
    }
    if (!String(criterion.evidence || "").trim()) {
      errors.push(`Falta evidencia para el criterio '${criterion.criterionId}'.`);
    }
    const demonstratedItems = criterion.demonstratedCoverageItemIds || [];
    const demonstratedBridges = criterion.demonstratedCoverageBridgeIds || [];
    if (demonstratedItems.some(id => !allowedItems.has(id))) {
      errors.push(`El criterio '${criterion.criterionId}' declaró un conocimiento no evaluado.`);
    }
    if (demonstratedBridges.some(id => !allowedBridges.has(id))) {
      errors.push(`El criterio '${criterion.criterionId}' declaró una relación no evaluada.`);
    }
  }
  return errors;
}

function criterionScore(status: AdaptiveCriterionStatus): number {
  if (status === "demonstrated") return 1;
  if (status === "partial") return 0.5;
  return 0;
}

function weightedScore(question: AdaptiveQuestionContract, criteria: AdaptiveCriterionJudgment[]): number {
  const resultById = new Map(criteria.map(result => [result.criterionId, result]));
  const totalWeight = question.criteria.reduce((sum, criterion) => sum + criterion.weight, 0);
  if (totalWeight <= 0) return 0;
  const total = question.criteria.reduce((sum, criterion) => {
    return sum + criterionScore(resultById.get(criterion.id)?.status || "not_demonstrated") * criterion.weight;
  }, 0);
  return Math.round((total / totalWeight) * 100) / 100;
}

function demonstratedQuestionCoverageScore(question: AdaptiveQuestionContract, state: AdaptiveCoverageState): number {
  const itemTargets = unique(question.coverageItemIds);
  const bridgeTargets = unique(question.coverageBridgeIds || []);
  const total = itemTargets.length + bridgeTargets.length;
  if (total === 0) return 0;
  const demonstrated = intersection(itemTargets, state.demonstratedCoverageItemIds).length
    + intersection(bridgeTargets, state.demonstratedCoverageBridgeIds).length;
  return Math.round((demonstrated / total) * 100) / 100;
}

function updateTarget(
  demonstrated: string[],
  unresolved: string[],
  atRisk: string[],
  targetIds: string[],
  status: AdaptiveCriterionStatus
): { demonstrated: string[]; unresolved: string[]; atRisk: string[] } {
  if (status === "demonstrated") {
    return {
      demonstrated: add(demonstrated, targetIds),
      unresolved: remove(unresolved, targetIds),
      atRisk: remove(atRisk, targetIds)
    };
  }
  if (status === "partial" || status === "not_demonstrated") {
    return {
      demonstrated,
      unresolved: add(unresolved, targetIds),
      atRisk: add(atRisk, targetIds)
    };
  }
  return { demonstrated, unresolved, atRisk };
}

function applyJudgments(
  state: AdaptiveCoverageState,
  question: AdaptiveQuestionContract,
  result: AdaptiveJudgeResult
): AdaptiveCoverageState {
  const next = cloneState(state);
  next.answeredQuestionIds = add(next.answeredQuestionIds, [question.id]);
  next.questionCount += 1;

  for (const judgment of result.criteria) {
    const definition = question.criteria.find(criterion => criterion.id === judgment.criterionId);
    if (!definition) continue;
    next.criterionStatuses[judgment.criterionId] = judgment.status;
    const explicitItems = judgment.demonstratedCoverageItemIds;
    const itemIdsForStatus = judgment.status === "demonstrated" && explicitItems
      ? definition.coverageItemIds
      : definition.coverageItemIds;
    const itemUpdate = updateTarget(
      next.demonstratedCoverageItemIds,
      next.unresolvedCoverageItemIds,
      next.atRiskCoverageItemIds,
      itemIdsForStatus,
      explicitItems && judgment.status === "demonstrated" ? "not_demonstrated" : judgment.status
    );
    next.demonstratedCoverageItemIds = itemUpdate.demonstrated;
    next.unresolvedCoverageItemIds = itemUpdate.unresolved;
    next.atRiskCoverageItemIds = itemUpdate.atRisk;
    if (explicitItems?.length && judgment.status !== "not_evaluable") {
      const confirmedItems = updateTarget(
        next.demonstratedCoverageItemIds,
        next.unresolvedCoverageItemIds,
        next.atRiskCoverageItemIds,
        explicitItems,
        "demonstrated"
      );
      next.demonstratedCoverageItemIds = confirmedItems.demonstrated;
      next.unresolvedCoverageItemIds = confirmedItems.unresolved;
      next.atRiskCoverageItemIds = confirmedItems.atRisk;
    }
    const explicitBridges = judgment.demonstratedCoverageBridgeIds;
    const bridgeIdsForStatus = definition.coverageBridgeIds || [];
    const bridgeUpdate = updateTarget(
      next.demonstratedCoverageBridgeIds,
      next.unresolvedCoverageBridgeIds,
      next.atRiskCoverageBridgeIds,
      bridgeIdsForStatus,
      explicitBridges && judgment.status === "demonstrated" ? "not_demonstrated" : judgment.status
    );
    next.demonstratedCoverageBridgeIds = bridgeUpdate.demonstrated;
    next.unresolvedCoverageBridgeIds = bridgeUpdate.unresolved;
    next.atRiskCoverageBridgeIds = bridgeUpdate.atRisk;
    if (explicitBridges?.length && judgment.status !== "not_evaluable") {
      const confirmedBridges = updateTarget(
        next.demonstratedCoverageBridgeIds,
        next.unresolvedCoverageBridgeIds,
        next.atRiskCoverageBridgeIds,
        explicitBridges,
        "demonstrated"
      );
      next.demonstratedCoverageBridgeIds = confirmedBridges.demonstrated;
      next.unresolvedCoverageBridgeIds = confirmedBridges.unresolved;
      next.atRiskCoverageBridgeIds = confirmedBridges.atRisk;
    }
  }

  return next;
}

function isCoverageComplete(state: AdaptiveCoverageState): boolean {
  return (
    intersection(state.requiredCoverageItemIds, state.demonstratedCoverageItemIds).length === state.requiredCoverageItemIds.length &&
    intersection(state.requiredCoverageBridgeIds, state.demonstratedCoverageBridgeIds).length === state.requiredCoverageBridgeIds.length &&
    intersection(state.requiredCoverageItemIds, state.atRiskCoverageItemIds).length === 0 &&
    intersection(state.requiredCoverageBridgeIds, state.atRiskCoverageBridgeIds).length === 0
  );
}

function targetIdsFromResult(
  question: AdaptiveQuestionContract,
  result: AdaptiveJudgeResult,
  state: AdaptiveCoverageState
): { itemIds: string[]; bridgeIds: string[] } {
  const itemIds = unique(result.criteria.flatMap(judgment => {
    const definition = question.criteria.find(criterion => criterion.id === judgment.criterionId);
    if (!definition) return [];
    if (judgment.status !== "demonstrated") return definition.coverageItemIds;
    return judgment.demonstratedCoverageItemIds
      ? difference(definition.coverageItemIds, judgment.demonstratedCoverageItemIds)
      : [];
  }));
  const bridgeIds = unique(result.criteria.flatMap(judgment => {
    const definition = question.criteria.find(criterion => criterion.id === judgment.criterionId);
    if (!definition) return [];
    if (judgment.status !== "demonstrated") return definition.coverageBridgeIds || [];
    return judgment.demonstratedCoverageBridgeIds
      ? difference(definition.coverageBridgeIds || [], judgment.demonstratedCoverageBridgeIds)
      : [];
  }));
  return {
    itemIds: itemIds.length ? itemIds : unique([...state.unresolvedCoverageItemIds, ...state.atRiskCoverageItemIds]),
    bridgeIds: bridgeIds.length ? bridgeIds : unique([...state.unresolvedCoverageBridgeIds, ...state.atRiskCoverageBridgeIds])
  };
}

export function selectNextAdaptiveQuestion(
  questions: AdaptiveQuestionContract[],
  state: AdaptiveCoverageState,
  targetItemIds: string[] = [],
  targetBridgeIds: string[] = []
): AdaptiveQuestionContract | null {
  const answered = new Set(state.answeredQuestionIds);
  const candidates = questions.filter(question => !answered.has(question.id));
  if (candidates.length === 0) return null;
  const unresolved = new Set([...state.unresolvedCoverageItemIds, ...state.atRiskCoverageItemIds]);
  const targetItems = new Set([...targetItemIds, ...unresolved]);
  const targetBridges = new Set([...targetBridgeIds, ...state.unresolvedCoverageBridgeIds, ...state.atRiskCoverageBridgeIds]);
  return [...candidates].sort((left, right) => {
    const leftScore =
      intersection(left.coverageItemIds, [...targetItems]).length * 4 +
      intersection(left.coverageBridgeIds || [], [...targetBridges]).length * 5;
    const rightScore =
      intersection(right.coverageItemIds, [...targetItems]).length * 4 +
      intersection(right.coverageBridgeIds || [], [...targetBridges]).length * 5;
    return rightScore - leftScore || left.id.localeCompare(right.id);
  })[0];
}

function followUpLimitReached(state: AdaptiveCoverageState, targetIds: string[]): boolean {
  return targetIds.some(id => (state.followUpsByTargetId[id] || 0) >= state.policy.maxFollowUpsPerTarget);
}

function incrementFollowUps(state: AdaptiveCoverageState, targetIds: string[]): void {
  for (const id of targetIds) state.followUpsByTargetId[id] = (state.followUpsByTargetId[id] || 0) + 1;
}

function baseResult(
  state: AdaptiveCoverageState,
  overrides: Partial<AdaptiveEvaluationResult> = {}
): AdaptiveEvaluationResult {
  return {
    evaluatorVersion: SMA_ADAPTIVE_COVERAGE_VERSION,
    verdict: "insufficient",
    score: 0,
    criteria: [],
    feedback: "La respuesta todavía no permite comprobar el dominio.",
    strengths: "No hay evidencia suficiente.",
    gaps: "Falta demostrar los criterios de la pregunta.",
    nextAction: "evaluation_error",
    nextTargetCoverageItemIds: [],
    nextTargetCoverageBridgeIds: [],
    nextQuestionId: null,
    reason: "No se pudo completar la evaluación.",
    state,
    ...overrides
  };
}

export async function evaluateAdaptiveAnswer(
  input: EvaluateAdaptiveAnswerInput,
  judge: AdaptiveAnswerJudge
): Promise<AdaptiveEvaluationResult> {
  const questionErrors = validateQuestion(input.question);
  if (questionErrors.length > 0) {
    return baseResult(input.state, { reason: questionErrors.join(" ") });
  }
  if (input.state.answeredQuestionIds.includes(input.question.id)) {
    return baseResult(input.state, {
      nextAction: "duplicate_submission",
      feedback: "Esta respuesta ya fue evaluada.",
      reason: "Se evitó procesar dos veces la misma pregunta."
    });
  }
  const responseText = input.responseText.trim();
  if (!responseText) {
    return baseResult(input.state, {
      nextAction: "invalid_response",
      feedback: "Escribe una respuesta antes de continuar.",
      reason: "Una respuesta vacía no puede aportar evidencia."
    });
  }
  if (input.state.questionCount >= input.state.policy.maxTotalQuestions) {
    return baseResult(input.state, {
      nextAction: "blocked",
      feedback: "Se alcanzó el límite de seguridad del examen sin cobertura completa.",
      reason: "Se detuvo el flujo para evitar un ciclo infinito."
    });
  }

  let judged: AdaptiveJudgeResult;
  try {
    judged = await judge.assess({ question: input.question, responseText, selectedChoiceId: input.selectedChoiceId });
  } catch (error) {
    if (error instanceof SmaEvaluationDiagnosticError) throw error;
    return baseResult(input.state, {
      nextAction: "evaluation_error",
      feedback: "No se pudo corregir esta respuesta. Puedes intentarlo de nuevo.",
      reason: error instanceof SmaEvaluationDiagnosticError
        ? error.diagnostic.userMessage
        : "El evaluador no respondió; no se modificó la cobertura."
    });
  }
  const judgeErrors = validateJudgeResult(input.question, judged);
  if (judgeErrors.length > 0) {
    return baseResult(input.state, {
      nextAction: "evaluation_error",
      feedback: "La corrección llegó incompleta y no se registró como dominio.",
      reason: judgeErrors.join(" ")
    });
  }

  const nextState = applyJudgments(input.state, input.question, judged);
  const target = targetIdsFromResult(input.question, judged, nextState);
  const hasNotEvaluable = judged.criteria.some(criterion => criterion.status === "not_evaluable");
  const hasPositiveEvidence = judged.criteria.some(criterion =>
    criterion.status === "demonstrated" || criterion.status === "partial"
  );
  // Si una respuesta demuestra una parte y deja otra pendiente, es parcial.
  // "not_demonstrated" solo produce un fallo global cuando ningún criterio
  // contiene evidencia válida. Así no se confunde una omisión con una
  // respuesta completamente equivocada.
  const hasIncorrect = judged.criteria.some(criterion => criterion.status === "not_demonstrated")
    && !hasPositiveEvidence;
  const hasCriticalFailure = !hasPositiveEvidence && input.question.criteria.some(criterion => {
    const judgment = judged.criteria.find(result => result.criterionId === criterion.id);
    return criterion.critical && judgment?.status === "not_demonstrated";
  });
  const complete = isCoverageComplete(nextState) && !hasNotEvaluable && !hasCriticalFailure;
  const rubricScore = weightedScore(input.question, judged.criteria);
  const coverageScore = demonstratedQuestionCoverageScore(input.question, nextState);
  const demonstratedWithoutFullCoverage = judged.criteria.some(judgment => {
    if (judgment.status !== "demonstrated") return false;
    const definition = input.question.criteria.find(criterion => criterion.id === judgment.criterionId);
    if (!definition) return false;
    const demonstratedItems = judgment.demonstratedCoverageItemIds || [];
    const demonstratedBridges = judgment.demonstratedCoverageBridgeIds || [];
    return definition.coverageItemIds.some(id => !demonstratedItems.includes(id))
      || (definition.coverageBridgeIds || []).some(id => !demonstratedBridges.includes(id));
  });
  // Para dominio completo exigimos cobertura explícita. Mientras la respuesta
  // siga en progreso, una etiqueta "parcial" conserva su valor proporcional;
  // pero una etiqueta "demostrado" incompleta se mantiene conservadora para
  // no regalar puntos por una cobertura que la IA no confirmó.
  const score = complete || demonstratedWithoutFullCoverage
    ? Math.min(rubricScore, coverageScore)
    : rubricScore;

  if (complete) {
    return baseResult(nextState, {
      verdict: "complete",
      score,
      criteria: judged.criteria,
      feedback: judged.feedback || "La respuesta demuestra los criterios necesarios.",
      strengths: judged.strengths || "La comprensión quedó demostrada.",
      gaps: judged.gaps || "No quedan vacíos críticos en la cobertura.",
      nextAction: "complete",
      reason: "La cobertura esencial y sus conexiones requeridas están demostradas.",
      state: nextState
    });
  }

  if (hasNotEvaluable) {
    return baseResult(nextState, {
      verdict: "insufficient",
      score,
      criteria: judged.criteria,
      feedback: judged.feedback || "Necesito una aclaración para evaluar esta respuesta.",
      strengths: judged.strengths || "Algunos elementos pueden ser útiles.",
      gaps: judged.gaps || "La respuesta no pudo interpretarse con suficiente claridad.",
      nextAction: "clarify",
      nextTargetCoverageItemIds: target.itemIds,
      nextTargetCoverageBridgeIds: target.bridgeIds,
      reason: "No se debe penalizar ni aprobar una respuesta que no pueda interpretarse.",
      state: nextState
    });
  }

  const nextAction: AdaptiveNextAction = hasIncorrect || hasCriticalFailure ? "reinforce" : "targeted_follow_up";
  const targetIds = unique([...target.itemIds, ...target.bridgeIds]);
  if (followUpLimitReached(nextState, targetIds)) {
    return baseResult(nextState, {
      verdict: hasIncorrect || hasCriticalFailure ? "incorrect" : "partial",
      score,
      criteria: judged.criteria,
      feedback: judged.feedback || "Todavía falta consolidar este punto.",
      strengths: judged.strengths || "Se conservaron los aciertos demostrados.",
      gaps: judged.gaps || "Queda una brecha que requiere reforzamiento.",
      nextAction: "blocked",
      nextTargetCoverageItemIds: target.itemIds,
      nextTargetCoverageBridgeIds: target.bridgeIds,
      reason: "Se alcanzó el límite de seguimiento para este vacío; debe pasar a reforzamiento.",
      state: nextState
    });
  }
  incrementFollowUps(nextState, targetIds);
  const nextQuestion = selectNextAdaptiveQuestion(
    input.availableQuestions || [],
    nextState,
    target.itemIds,
    target.bridgeIds
  );
  if (!nextQuestion) {
    return baseResult(nextState, {
      verdict: hasIncorrect || hasCriticalFailure ? "incorrect" : "partial",
      score,
      criteria: judged.criteria,
      feedback: judged.feedback || "La cobertura aún no está completa.",
      strengths: judged.strengths || "Se identificaron los elementos demostrados.",
      gaps: judged.gaps || "No existe otra pregunta disponible para comprobar el vacío.",
      nextAction: "blocked",
      nextTargetCoverageItemIds: target.itemIds,
      nextTargetCoverageBridgeIds: target.bridgeIds,
      reason: "No se puede afirmar dominio sin una pregunta que cubra el vacío pendiente.",
      state: nextState
    });
  }
  return baseResult(nextState, {
    verdict: hasIncorrect || hasCriticalFailure ? "incorrect" : "partial",
    score,
    criteria: judged.criteria,
    feedback: judged.feedback || "La respuesta necesita una comprobación adicional.",
    strengths: judged.strengths || "Se conservaron los aciertos demostrados.",
    gaps: judged.gaps || "Falta demostrar algunos criterios.",
    nextAction,
    nextTargetCoverageItemIds: target.itemIds,
    nextTargetCoverageBridgeIds: target.bridgeIds,
    nextQuestionId: nextQuestion.id,
    reason: "Se seleccionó una pregunta nueva enfocada en la brecha detectada.",
    state: nextState
  });
}
