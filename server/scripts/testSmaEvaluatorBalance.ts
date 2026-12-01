import assert from "node:assert/strict";
import {
  AdaptiveAnswerJudge,
  createAdaptiveCoverageState,
  evaluateAdaptiveAnswer
} from "../sma/adaptiveCoverageEvaluator";
import { simulationCases, SimulationVariant } from "./smaEvaluatorSimulationFixtures";

function scriptedJudge(variant: SimulationVariant): AdaptiveAnswerJudge {
  return {
    async assess({ question }): Promise<any> {
      const itemIds = variant === "complete"
        ? question.coverageItemIds
        : variant === "partial"
          ? question.coverageItemIds.slice(0, Math.max(1, Math.ceil(question.coverageItemIds.length / 2)))
          : [];
      const bridgeIds = variant === "complete"
        ? question.coverageBridgeIds || []
        : variant === "partial"
          ? []
          : [];
      return {
        criteria: question.criteria.map((criterion, index) => ({
          criterionId: criterion.id,
          status: variant === "complete"
            ? "demonstrated"
            : variant === "incorrect"
              ? "not_demonstrated"
              : index === 0
                ? "partial"
                : "not_demonstrated",
          evidence: variant === "complete"
            ? "La respuesta demuestra el criterio con una decisión, una relación y un resultado observable."
            : variant === "partial"
              ? "La respuesta contiene una parte válida, pero deja un requisito sin demostrar."
              : "La respuesta no demuestra el criterio solicitado.",
          demonstratedCoverageItemIds: itemIds.filter(id => criterion.coverageItemIds.includes(id)),
          demonstratedCoverageBridgeIds: bridgeIds.filter(id => criterion.coverageBridgeIds?.includes(id))
        })),
        feedback: "Resultado de simulación.",
        strengths: variant === "incorrect" ? "" : "Se identificaron elementos del caso.",
        gaps: variant === "complete" ? "" : "Queda un punto por demostrar."
      };
    }
  };
}

const expectedVerdicts: Record<SimulationVariant, string> = {
  complete: "complete",
  partial: "partial",
  incorrect: "incorrect"
};

const results: string[] = [];
for (const simulation of simulationCases) {
  for (const variant of ["complete", "partial", "incorrect"] as SimulationVariant[]) {
    const result = await evaluateAdaptiveAnswer({
      question: simulation.question,
      responseText: simulation.responses[variant],
      state: createAdaptiveCoverageState(
        simulation.question.coverageItemIds,
        simulation.question.coverageBridgeIds
      ),
      availableQuestions: [simulation.question]
    }, scriptedJudge(variant));
    assert.equal(result.verdict, expectedVerdicts[variant], `${simulation.question.id}/${variant}`);
    if (variant === "complete") assert.equal(result.score, 1, `${simulation.question.id}/complete score`);
    if (variant === "partial") assert.ok(result.score > 0 && result.score < 1, `${simulation.question.id}/partial score`);
    if (variant === "incorrect") assert.equal(result.score, 0, `${simulation.question.id}/incorrect score`);
    results.push(`${simulation.question.id} | ${variant} | ${result.verdict} | ${result.score}`);
  }
}

console.log(results.join("\n"));
console.log("OK: 9 casos simulados; el evaluador separa completa, parcial e incorrecta sin usar longitud ni IA.");

const partialWithoutExplicitIds = await evaluateAdaptiveAnswer({
  question: simulationCases[0].question,
  responseText: simulationCases[0].responses.partial,
  state: createAdaptiveCoverageState(
    simulationCases[0].question.coverageItemIds,
    simulationCases[0].question.coverageBridgeIds
  ),
  availableQuestions: []
}, {
  async assess({ question }): Promise<any> {
    return {
      criteria: question.criteria.map(criterion => ({
        criterionId: criterion.id,
        status: criterion.id === "q3-decision" ? "partial" : "not_demonstrated",
        evidence: "Hay una parte válida, pero falta completar la relación.",
        demonstratedCoverageItemIds: [],
        demonstratedCoverageBridgeIds: []
      })),
      feedback: "La respuesta es parcialmente válida.",
      strengths: "Se reconoce una parte del enfoque.",
      gaps: "Falta completar la aplicación."
    };
  }
});
assert.equal(partialWithoutExplicitIds.verdict, "partial");
assert.equal(partialWithoutExplicitIds.score, 0.25);
console.log("OK: una evaluación parcial sin IDs explícitos conserva una puntuación proporcional y deja la cobertura pendiente.");
