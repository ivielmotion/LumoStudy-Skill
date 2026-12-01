import assert from "node:assert/strict";
import { SmaUnitKnowledgeMaster } from "../../src/smaExamTypes";
import { AIProvider } from "../knowledge/lessonAnalyzer";
import { createSmaRegistry, prepareSmaExamPackage } from "../sma/runtime";
import { toPublicSmaPackage } from "../sma/repository";
import { createSma1QuestionBlueprints } from "../sma/questionBlueprint";

const master: SmaUnitKnowledgeMaster = {
  id: "master-planner-test",
  courseId: "course-planner-test",
  unitId: "unit-planner-test",
  version: 1,
  generatorVersion: "test",
  provider: "test",
  model: "test",
  sourceFingerprint: "fingerprint-planner-test",
  status: "ready",
  generatedAt: new Date(0).toISOString(),
  updatedAt: new Date(0).toISOString(),
  includedLessonIds: ["lesson-a", "lesson-b"],
  concepts: [
    { id: "C1", name: "Interpretación del escenario", importance: "critical", definition: "Interpreta la situación.", application: "Diagnostica antes de decidir.", lessonIds: ["lesson-a"], sourceFragmentIds: ["fragment-a"] },
    { id: "C2", name: "Elección fundamentada", importance: "critical", definition: "Elige una acción coherente.", application: "Convierte el análisis en acción.", lessonIds: ["lesson-b"], sourceFragmentIds: ["fragment-b"] },
    { id: "C3", name: "Comprobación del resultado", importance: "high", definition: "Observa el efecto de la acción.", application: "Comprueba y ajusta.", lessonIds: ["lesson-a"], sourceFragmentIds: ["fragment-a"] },
    { id: "C4", name: "Ajuste por evidencia", importance: "medium", definition: "Modifica la respuesta según la evidencia.", application: "Mejora la siguiente decisión.", lessonIds: ["lesson-b"], sourceFragmentIds: ["fragment-b"] }
  ],
  bridges: [{ id: "B1", conceptAId: "C1", conceptBId: "C2", description: "El contexto orienta la decisión.", lessonIds: ["lesson-a", "lesson-b"], sourceFragmentIds: ["fragment-a", "fragment-b"] }],
  antipatterns: [{ id: "A1", name: "Decidir sin revisar", erroneousBelief: "La primera acción siempre basta.", technicalReality: "La acción debe comprobarse.", evaluationUse: "Alternativa rápida sin diagnóstico.", conceptIds: ["C1", "C2"], sourceFragmentIds: ["fragment-a", "fragment-b"] }],
  rubric: {
    expert: { label: "Experto", description: "Integra los conocimientos.", minimumScore: 0.85 },
    competent: { label: "Competente", description: "Aplica una parte suficiente.", minimumScore: 0.7 },
    insufficient: { label: "Insuficiente", description: "Responde de forma genérica.", minimumScore: 0 }
  },
  transferContexts: [
    { key: "salud", label: "Salud comunitaria", description: "Una decisión de prevención local.", suitabilityReason: "Permite aplicar el conocimiento." },
    { key: "deporte", label: "Deporte", description: "Una decisión táctica con consecuencias.", suitabilityReason: "Permite transferir la idea." },
    { key: "educacion", label: "Educación", description: "Una intervención en el aula.", suitabilityReason: "Permite observar resultados." }
  ],
  coverage: { requiredConceptIds: ["C1", "C2", "C3", "C4"], supportingConceptIds: [], includedLessonIds: ["lesson-a", "lesson-b"] },
  isCurrent: true
};

const provider: AIProvider = {
  analyze: async (_content, instruction, schema) => {
    if (schema?.properties?.interactions?.items && !schema?.properties?.interactions?.items?.properties?.correctChoiceId) {
      const blueprintIds = [...instruction.matchAll(/"blueprintId":"([^"]+)"/g)].map(match => match[1]);
      return JSON.stringify({
        interactions: blueprintIds.map((blueprintId, index) => ({
          position: index + 1,
          blueprintId,
          scenarioKey: "deporte",
          prompt: `Una entrenadora observa señales contradictorias durante una práctica. Debe elegir un ajuste para la situación ${index + 1} y comprobar después si el cambio mejora el desempeño sin confundir una señal aislada. ¿Qué ajuste harías y qué señal del caso usarías para justificar que es adecuado?`,
          conceptIds: ["C1", "C2", "C3", "C4"],
          rubric: [
            { id: "r1", label: "Aplicación", description: "Aplica los conocimientos al caso.", weight: 0.5 },
            { id: "r2", label: "Justificación", description: "Relaciona la decisión con una señal observable.", weight: 0.5 }
          ],
          referenceAnswerOutline: ["La decisión debe responder al contexto y comprobar su efecto."]
        }))
      });
    }
    if (schema?.properties?.interactions?.items?.properties?.correctChoiceId) {
      const scenarioKey = instruction.match(/"transferContextKey":"([^"]+)"/)?.[1] || "deporte";
      return JSON.stringify({
        interactions: [{
          position: 1,
          blueprintId: "sma1-open-case-1-1",
          title: "Una decisión con seguimiento",
          stimulus: "Una entrenadora observa señales contradictorias durante una práctica. Debe elegir un ajuste para el resto del grupo y comprobar después si el cambio mejora el desempeño sin confundir un dato aislado.",
          scenarioKey,
           choices: [
             { id: "A", label: "Opción A", text: "Seguir la señal más reciente y ajustar la práctica sin comparar el resto del contexto." },
             { id: "B", label: "Opción B", text: "Comparar las señales del contexto y ajustar la práctica según la relación entre ellas." },
             { id: "C", label: "Opción C", text: "Seguir la consecuencia más visible y mantener el ajuste que parezca mejorar el ritmo." }
           ],
           choiceActions: [
             { id: "A", actions: ["Seguir la señal más reciente y ajustar la práctica sin comparar el resto del contexto."] },
             { id: "B", actions: ["Comparar las señales del contexto y ajustar la práctica según la relación entre ellas."] },
             { id: "C", actions: ["Seguir la consecuencia más visible y mantener el ajuste que parezca mejorar el ritmo."] }
           ],
          correctChoiceId: "B",
          prompt: "¿Qué debería hacer la entrenadora para elegir y comprobar el ajuste?",
          conceptIds: ["C1", "C2", "C3", "C4"],
          rubric: [
            { id: "r1", label: "Elección", description: "Selecciona la alternativa sustentada.", weight: 0.4 },
            { id: "r2", label: "Justificación", description: "Explica la relación entre acción y consecuencia.", weight: 0.6 }
          ],
          referenceAnswerOutline: ["sma1-mil-1-1", "C1: revisa el contexto.", "C2: aplica una decisión.", "C3: comprueba el efecto.", "C4: ajusta según la evidencia."]
        }]
      });
    }

    throw new Error("El evaluador no forma parte de esta prueba.");
  }
};

const registry = createSmaRegistry({ provider });
const examPackage = await prepareSmaExamPackage(master, registry, 1, [], []);

assert.equal(examPackage.methodId, "integrated_case");
assert.equal(examPackage.methodVersion, "6.0.0-lab-copy-controlled-repair");
assert.deepEqual(examPackage.methodIds, ["integrated_case"]);
assert.equal(examPackage.plan.blocks.length, 1);
assert.equal(examPackage.plan.blocks[0].generatorId, "open_case");
assert.equal(examPackage.plan.blocks[0].generatorVersion, "3.0.0-lab-copy-controlled-repair");
assert.equal(examPackage.interactions.length, 2);
assert.deepEqual(
  examPackage.interactions.map(interaction => interaction.methodId),
  ["integrated_case", "integrated_case"]
);
assert.deepEqual(examPackage.coverage.uncoveredItemIds, []);
assert.equal(examPackage.masterId, master.id);
assert.equal(examPackage.masterVersion, master.version);

const publicPackage = toPublicSmaPackage(examPackage, "Examen SMA");
const publicInteraction = publicPackage.interactions[0];
assert.deepEqual(Object.keys(publicInteraction).sort(), ["id", "interactionType", "position", "prompt", "responseInstruction", "stimulus", "title"].sort());
assert.ok(!("rubric" in publicInteraction));
assert.ok(!("referenceAnswerOutline" in publicInteraction));
assert.ok(!("conceptIds" in publicInteraction));
assert.ok(!("blueprintId" in publicInteraction));

const storytellingConcepts = Array.from({ length: 26 }, (_, index) => ({
  ...master.concepts[0],
  id: `STORY-C${index + 1}`,
  name: `Concepto Storytelling ${index + 1}`,
  lessonIds: [`story-lesson-${(index % 3) + 1}`],
  sourceFragmentIds: [`story-fragment-${index + 1}`]
}));
const storytellingBridges = Array.from({ length: 10 }, (_, index) => ({
  ...master.bridges[0],
  id: `STORY-B${index + 1}`,
  conceptAId: storytellingConcepts[index * 2].id,
  conceptBId: storytellingConcepts[index * 2 + 1].id,
  lessonIds: ["story-lesson-1", "story-lesson-2"],
  sourceFragmentIds: [`story-fragment-${index * 2 + 1}`, `story-fragment-${index * 2 + 2}`]
}));
const storytellingMaster = {
  ...master,
  id: "master-storytelling-shape-test",
  includedLessonIds: ["story-lesson-1", "story-lesson-2", "story-lesson-3"],
  concepts: storytellingConcepts,
  bridges: storytellingBridges,
  coverage: { ...master.coverage, requiredConceptIds: storytellingConcepts.map(concept => concept.id), supportingConceptIds: [], includedLessonIds: ["story-lesson-1", "story-lesson-2", "story-lesson-3"] }
};
const storytellingBlueprints = createSma1QuestionBlueprints(storytellingMaster, 1);
assert.equal(storytellingBlueprints.length, 5);
assert.equal(storytellingBlueprints.slice(0, 4).length, 4);
assert.equal(storytellingBlueprints.at(-1)?.targetConceptIds.length, 26);
assert.equal(new Set(storytellingBlueprints.map(blueprint => blueprint.id)).size, 5);

const storytellingFollowUp = createSma1QuestionBlueprints(
  storytellingMaster,
  2,
  [],
  storytellingBlueprints.map(blueprint => blueprint.targetConceptIds).flat().slice(0, 20)
);
assert.ok(storytellingFollowUp.length >= 1 && storytellingFollowUp.length <= 4);
assert.equal(storytellingFollowUp.some(blueprint => blueprint.targetConceptIds.length === 26), false);

console.log("OK: SMA1 selecciona Caso Integrado, genera preguntas abiertas y conserva el origen de la pregunta.");
