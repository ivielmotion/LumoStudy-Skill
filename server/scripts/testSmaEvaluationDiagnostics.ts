import assert from "node:assert/strict";
import {
  diagnoseSmaEvaluationFailure,
  SmaEvaluationDiagnosticError
} from "../sma/evaluationDiagnostics";
import { evaluateInteractionWithAdaptiveCoverage } from "../sma/adaptiveEvaluationAdapter";

const timeout = diagnoseSmaEvaluationFailure(new Error("El proveedor de IA no respondió dentro del tiempo permitido."));
assert.equal(timeout.category, "timeout");
assert.match(timeout.userMessage, /tardó demasiado/);

const provider = diagnoseSmaEvaluationFailure(Object.assign(new Error("request failed"), { status: 529 }));
assert.equal(provider.category, "provider_http");
assert.equal(provider.status, 529);
assert.match(provider.userMessage, /estado 529/);

const invalid = diagnoseSmaEvaluationFailure(new Error("El evaluador de SMA no devolvió JSON válido."));
assert.equal(invalid.category, "invalid_provider_response");

const configuration = diagnoseSmaEvaluationFailure(new Error("OPENROUTER_API_KEY no configurada."));
assert.equal(configuration.category, "configuration");

const wrapped = new SmaEvaluationDiagnosticError(provider);
assert.deepEqual(diagnoseSmaEvaluationFailure(wrapped), provider);

let observedOptions: { responseFormat?: boolean } | undefined;
let observedPrompt = "";
const fakeProvider = {
  analyze: async (prompt: string, _instruction: string, _schema: unknown, _signal?: AbortSignal, options?: { responseFormat?: boolean }) => {
    observedPrompt = prompt;
    observedOptions = options;
    return `Texto previo\n${JSON.stringify({
      criteria: [{
        criterionId: "criterion-1",
        status: "demonstrated",
        evidence: "La respuesta identifica la decisión y la relaciona con el caso.",
        feedback: "Relación clara.",
        demonstratedCoverageItemIds: ["concept-1"],
        demonstratedCoverageBridgeIds: []
      }],
      feedback: "La respuesta conecta la decisión con el resultado.",
      strengths: "Explica la decisión con evidencia.",
      gaps: "No quedan faltantes críticos."
    })}`;
  }
};
const evaluation = await evaluateInteractionWithAdaptiveCoverage({
  master: {
    unitId: "unit-1",
    concepts: [{ id: "concept-1", name: "Concepto", definition: "Definición", application: "Aplicación" }],
    bridges: []
  } as any,
  interaction: {
    id: "interaction-1",
    prompt: "¿Qué decisión tomarías en este caso?",
    coverageItemIds: ["concept-1"],
    rubric: [{ id: "criterion-1", label: "Decisión", description: "Identifica la decisión", weight: 1 }]
  } as any,
  responseText: "Tomaría la decisión y la aplicaría al caso.",
  provider: fakeProvider as any,
  methodName: "Prueba",
  evaluatorInstruction: "Evalúa la respuesta."
});
assert.equal(evaluation.verdict, "complete");
assert.equal(observedOptions?.responseFormat, false);

const integrationConceptIds = Array.from({ length: 10 }, (_, index) => `concept-${index + 1}`);
const integrationBridgeIds = ["bridge-1", "bridge-2"];
let integrationPrompt = "";
const integrationProvider = {
  analyze: async (prompt: string) => {
    integrationPrompt = prompt;
    return JSON.stringify({
      criteria: [{
        criterionId: "integration-coverage",
        status: "partial",
        evidence: "La respuesta aplica parte de los conocimientos del caso, pero deja conexiones sin demostrar.",
        feedback: "Faltan algunas relaciones entre los conceptos.",
        demonstratedCoverageItemIds: integrationConceptIds.slice(0, 3),
        demonstratedCoverageBridgeIds: integrationBridgeIds.slice(0, 1)
      }],
      feedback: "La respuesta cubre una parte del caso integrador.",
      strengths: "Relaciona tres conceptos con el caso.",
      gaps: "Faltan conceptos y conexiones por demostrar."
    });
  }
};
const integrationEvaluation = await evaluateInteractionWithAdaptiveCoverage({
  master: {
    unitId: "unit-integration",
    concepts: integrationConceptIds.map(id => ({
      id,
      name: `Nombre ${id}`,
      definition: `Definición de ${id}`,
      application: `Aplicación de ${id}`
    })),
    bridges: integrationBridgeIds.map((id, index) => ({
      id,
      conceptAId: integrationConceptIds[index],
      conceptBId: integrationConceptIds[index + 1],
      description: `Conexión ${id}`
    }))
  } as any,
  interaction: {
    id: "integration-interaction",
    prompt: "¿Cómo resolverías este caso integrando los conocimientos?",
    coverageItemIds: integrationConceptIds,
    coverageBridgeIds: integrationBridgeIds,
    rubric: integrationConceptIds.map((id, index) => ({
      id: `criterion-${index + 1}`,
      label: `Criterio ${id}`,
      description: `Comprueba ${id}`,
      weight: 1
    })),
    referenceAnswerOutline: ["Referencia integradora"]
  } as any,
  responseText: "Aplicaría los tres primeros conceptos al caso.",
  provider: integrationProvider as any,
  methodName: "Prueba integradora",
  evaluatorInstruction: "Evalúa solo lo que la respuesta demuestra."
});
assert.equal(integrationEvaluation.verdict, "partial");
assert.equal(integrationEvaluation.criterionEvaluations?.length, 10);
assert.deepEqual(integrationEvaluation.evaluatedCoverageItemIds, integrationConceptIds.slice(0, 3));
assert.deepEqual(integrationEvaluation.nextTargetCoverageBridgeIds, integrationBridgeIds);
assert.match(integrationPrompt, /integration-coverage/);
assert.doesNotMatch(integrationPrompt, /criterion-10/);
assert.match(observedPrompt, /criterion-1/);

console.log("SMA evaluation diagnostics: OK");
