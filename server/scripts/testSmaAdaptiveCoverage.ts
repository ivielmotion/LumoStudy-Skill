import assert from "node:assert/strict";
import {
  AdaptiveAnswerJudge,
  AdaptiveCoverageState,
  AdaptiveJudgeRequest,
  AdaptiveJudgeResult,
  AdaptiveQuestionContract,
  createAdaptiveCoverageState,
  evaluateAdaptiveAnswer
} from "../sma/adaptiveCoverageEvaluator";
import { judgeTextDeniesCoverageGap } from "../sma/adaptiveEvaluationAdapter";

assert.equal(judgeTextDeniesCoverageGap("No se observan vacíos importantes en la respuesta."), true);
assert.equal(judgeTextDeniesCoverageGap("Falta demostrar la conexión entre ambos conocimientos."), false);

const questionOne: AdaptiveQuestionContract = {
  id: "q-1",
  prompt: "¿Qué decisión responde mejor al caso y por qué?",
  coverageItemIds: ["C1"],
  coverageBridgeIds: ["B1"],
  scenarioKey: "biblioteca",
  format: "choice",
  requiresJustification: true,
  criteria: [
    { id: "choice", label: "Decisión", description: "Elige la intervención coherente.", weight: 0.4, coverageItemIds: ["C1"], critical: true },
    { id: "reason", label: "Justificación", description: "Relaciona la evidencia con la decisión.", weight: 0.6, coverageItemIds: ["C1"], coverageBridgeIds: ["B1"] }
  ]
};

const questionOneFollowUp: AdaptiveQuestionContract = {
  ...questionOne,
  id: "q-1-follow-up",
  prompt: "¿Qué cambiarías en esa decisión para que responda a la evidencia del caso?",
  scenarioKey: "taller",
  format: "open"
};

const questionTwo: AdaptiveQuestionContract = {
  id: "q-2",
  prompt: "¿Qué resultado comprobarías después de aplicar la decisión?",
  coverageItemIds: ["C2"],
  criteria: [
    { id: "result", label: "Resultado", description: "Define una comprobación observable.", weight: 1, coverageItemIds: ["C2"], critical: true }
  ]
};

const broadQuestion: AdaptiveQuestionContract = {
  id: "q-broad",
  prompt: "¿Qué decisión demuestra ambos conocimientos?",
  coverageItemIds: ["C1", "C2"],
  criteria: [
    { id: "integration", label: "Integración", description: "Relaciona ambos conocimientos.", weight: 1, coverageItemIds: ["C1", "C2"], critical: true }
  ]
};

function judgment(question: AdaptiveQuestionContract, status: "demonstrated" | "partial" | "not_demonstrated" | "not_evaluable"): AdaptiveJudgeResult {
  return {
    criteria: question.criteria.map(criterion => ({
      criterionId: criterion.id,
      status,
      evidence: `Evidencia simulada para ${criterion.id}.`
    })),
    feedback: "Retroalimentación simulada.",
    strengths: status === "demonstrated" ? "Integra la decisión y la evidencia." : "Se identificó lo que sí aparece.",
    gaps: status === "demonstrated" ? "" : "Falta demostrar el criterio pendiente."
  };
}

function scriptedJudge(): AdaptiveAnswerJudge {
  return {
    async assess(request: AdaptiveJudgeRequest): Promise<AdaptiveJudgeResult> {
      const answer = request.responseText.toLowerCase();
      if (answer.includes("falla del evaluador")) throw new Error("fallo simulado");
      if (answer.includes("respuesta ambigua")) return judgment(request.question, "not_evaluable");
      if (answer.includes("palabras clave") || answer.includes("copiada") || answer.includes("incorrecta")) {
        return judgment(request.question, "not_demonstrated");
      }
      if (answer.includes("parcial")) return judgment(request.question, "partial");
      return judgment(request.question, "demonstrated");
    }
  };
}

function baseState(policy?: AdaptiveCoverageState["policy"]): AdaptiveCoverageState {
  return createAdaptiveCoverageState(["C1", "C2"], ["B1"], policy);
}

const questions = [questionOne, questionOneFollowUp, questionTwo];
const judge = scriptedJudge();

const empty = await evaluateAdaptiveAnswer({ question: questionOne, responseText: "", state: baseState(), availableQuestions: questions }, judge);
assert.equal(empty.nextAction, "invalid_response");
assert.equal(empty.state.questionCount, 0);

const unclear = await evaluateAdaptiveAnswer({ question: questionOne, responseText: "respuesta ambigua", state: baseState(), availableQuestions: questions }, judge);
assert.equal(unclear.nextAction, "clarify");
assert.equal(unclear.state.questionCount, 1);
assert.deepEqual(unclear.state.demonstratedCoverageItemIds, []);

const partial = await evaluateAdaptiveAnswer({ question: questionOne, responseText: "respuesta parcial", state: baseState(), availableQuestions: questions }, judge);
assert.equal(partial.verdict, "partial");
assert.equal(partial.nextAction, "targeted_follow_up");
assert.equal(partial.nextQuestionId, "q-1-follow-up");
assert.ok(partial.state.atRiskCoverageItemIds.includes("C1"));

const incorrect = await evaluateAdaptiveAnswer({ question: questionOne, responseText: "respuesta incorrecta", state: baseState(), availableQuestions: questions }, judge);
assert.equal(incorrect.verdict, "incorrect");
assert.equal(incorrect.nextAction, "reinforce");
assert.equal(incorrect.nextQuestionId, "q-1-follow-up");

const copied = await evaluateAdaptiveAnswer({ question: questionOne, responseText: "respuesta copiada con palabras clave", state: baseState(), availableQuestions: questions }, judge);
assert.equal(copied.nextAction, "reinforce");
assert.equal(copied.score, 0);

const firstCorrect = await evaluateAdaptiveAnswer({ question: questionOne, responseText: "respuesta correcta", state: baseState(), availableQuestions: questions }, judge);
assert.equal(firstCorrect.verdict, "partial");
assert.equal(firstCorrect.nextAction, "targeted_follow_up");
assert.equal(firstCorrect.nextQuestionId, "q-2");
assert.deepEqual(firstCorrect.state.demonstratedCoverageItemIds, ["C1"]);
assert.deepEqual(firstCorrect.state.demonstratedCoverageBridgeIds, ["B1"]);

const finished = await evaluateAdaptiveAnswer({ question: questionTwo, responseText: "respuesta correcta", state: firstCorrect.state, availableQuestions: questions }, judge);
assert.equal(finished.verdict, "complete");
assert.equal(finished.nextAction, "complete");
assert.equal(finished.nextQuestionId, null);
assert.deepEqual(finished.state.unresolvedCoverageItemIds, []);
assert.deepEqual(finished.state.atRiskCoverageItemIds, []);

const duplicate = await evaluateAdaptiveAnswer({ question: questionOne, responseText: "otra respuesta", state: firstCorrect.state, availableQuestions: questions }, judge);
assert.equal(duplicate.nextAction, "duplicate_submission");
assert.equal(duplicate.state.questionCount, firstCorrect.state.questionCount);

const providerFailure = await evaluateAdaptiveAnswer({ question: questionOne, responseText: "falla del evaluador", state: baseState(), availableQuestions: questions }, judge);
assert.equal(providerFailure.nextAction, "evaluation_error");
assert.equal(providerFailure.state.questionCount, 0);

const incompleteJudge: AdaptiveAnswerJudge = {
  async assess(request): Promise<AdaptiveJudgeResult> {
    return { criteria: [{ criterionId: request.question.criteria[0].id, status: "demonstrated", evidence: "Una sola evidencia." }] };
  }
};
const malformed = await evaluateAdaptiveAnswer({ question: questionOne, responseText: "respuesta correcta", state: baseState(), availableQuestions: questions }, incompleteJudge);
assert.equal(malformed.nextAction, "evaluation_error");
assert.equal(malformed.state.questionCount, 0);

const invalidQuestion = await evaluateAdaptiveAnswer({
  question: { ...questionOne, criteria: [{ ...questionOne.criteria[0], coverageItemIds: [], coverageBridgeIds: [] }] },
  responseText: "respuesta correcta",
  state: baseState(),
  availableQuestions: questions
}, judge);
assert.equal(invalidQuestion.nextAction, "evaluation_error");

const limitedState = baseState({ maxTotalQuestions: 10, maxFollowUpsPerTarget: 1 });
const firstPartial = await evaluateAdaptiveAnswer({ question: questionOne, responseText: "respuesta parcial", state: limitedState, availableQuestions: questions }, judge);
const secondPartial = await evaluateAdaptiveAnswer({ question: questionOneFollowUp, responseText: "respuesta parcial", state: firstPartial.state, availableQuestions: questions }, judge);
assert.equal(secondPartial.nextAction, "blocked");
assert.match(secondPartial.reason, /límite de seguimiento/);

const maxedState = baseState({ maxTotalQuestions: 1, maxFollowUpsPerTarget: 2 });
const maxed = await evaluateAdaptiveAnswer({ question: questionOne, responseText: "respuesta correcta", state: { ...maxedState, questionCount: 1 }, availableQuestions: questions }, judge);
assert.equal(maxed.nextAction, "blocked");
assert.equal(maxed.state.questionCount, 1);

const explicitPartial: AdaptiveAnswerJudge = {
  async assess(request): Promise<AdaptiveJudgeResult> {
    return {
      criteria: [{
        criterionId: request.question.criteria[0].id,
        status: "demonstrated",
        evidence: "Demuestra C1, pero no C2.",
        demonstratedCoverageItemIds: ["C1"]
      }]
    };
  }
};
const explicitCoverage = await evaluateAdaptiveAnswer({ question: broadQuestion, responseText: "respuesta correcta", state: baseState(), availableQuestions: [questionTwo] }, explicitPartial);
assert.equal(explicitCoverage.verdict, "partial");
assert.equal(explicitCoverage.score, 0.5);
assert.equal(explicitCoverage.nextAction, "targeted_follow_up");
assert.deepEqual(explicitCoverage.state.demonstratedCoverageItemIds, ["C1"]);
assert.deepEqual(explicitCoverage.state.unresolvedCoverageItemIds, ["C2"]);

const explicitAmbiguous: AdaptiveAnswerJudge = {
  async assess(request): Promise<AdaptiveJudgeResult> {
    return {
      criteria: [{
        criterionId: request.question.criteria[0].id,
        status: "not_evaluable",
        evidence: "La respuesta no permite decidir.",
        demonstratedCoverageItemIds: ["C1"]
      }]
    };
  }
};
const ambiguousWithIds = await evaluateAdaptiveAnswer({ question: broadQuestion, responseText: "respuesta ambigua", state: baseState(), availableQuestions: [questionTwo] }, explicitAmbiguous);
assert.equal(ambiguousWithIds.nextAction, "clarify");
assert.deepEqual(ambiguousWithIds.state.demonstratedCoverageItemIds, []);

console.log("OK: SMA adaptativo evalúa criterios, protege el estado, detecta vacíos, evita duplicados y termina sin cobertura falsa.");
