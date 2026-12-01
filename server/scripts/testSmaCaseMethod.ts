import assert from "node:assert/strict";
import { Course, CourseUnit, Lesson, SourceFragment, SourceMaterial } from "../../src/types";
import { AIProvider } from "../knowledge/lessonAnalyzer";
import { ICourseRepository } from "../persistence/courseRepository";
import { generateSmaUnitKnowledgeMaster } from "../sma/masterGenerator";
import { SmaMethodRegistry } from "../sma/methodRegistry";
import { selectSmaMethod } from "../sma/methodSelector";
import { createIntegratedCaseMethod } from "../sma/methods/caseIntegratedMethod";
import { createPairSynthesisMethod } from "../sma/methods/pairSynthesisMethod";
import { loadSmaSourceBundle } from "../sma/sourceBundle";

const course: Course = { id: "course-sma-test", title: "Curso SMA", description: "", createdAt: new Date(0).toISOString() };
const unit: CourseUnit = { id: "unit-sma-test", courseId: course.id, title: "Unidad integrada", order: 1 };
const lessons: Lesson[] = [
  { id: "lesson-a", unitId: unit.id, title: "Contexto", order: 1, summary: "Contexto original.", knowledgeItems: [] },
  { id: "lesson-b", unitId: unit.id, title: "Aplicación", order: 2, summary: "Aplicación original.", knowledgeItems: [] }
];
const materials: SourceMaterial[] = lessons.map((lesson, index) => ({
  id: `material-${index}`,
  lessonId: lesson.id,
  title: lesson.title,
  fileName: `${lesson.id}.txt`,
  fileType: "text/plain",
  textContent: `${lesson.title}: TEXTO ORIGINAL SECRETO ${index} que solo debe usarse al crear el Documento Maestro.`,
  uploadedAt: new Date(0).toISOString(),
  status: "ready",
  contentHash: `hash-${index}`
}));
const fragments: SourceFragment[] = lessons.map((lesson, index) => ({
  id: `fragment-${index}`,
  materialId: materials[index].id,
  lessonId: lesson.id,
  order: 1,
  text: `${lesson.title}: evidencia original de la lección.`
}));

const repo = {
  getCourse: async () => course,
  getUnits: async () => [unit],
  getLessons: async () => lessons,
  getCourseKnowledge: async () => undefined,
  getKnowledgeRelations: async () => [],
  getMaterialsForLesson: async (_courseId: string, lessonId: string) => materials.filter(material => material.lessonId === lessonId),
  getFragmentsForLesson: async (_courseId: string, lessonId: string) => fragments.filter(fragment => fragment.lessonId === lessonId)
} as unknown as ICourseRepository;

const capturedInputs: string[] = [];
const provider: AIProvider = {
  analyze: async (textContent, systemInstruction, schema) => {
    capturedInputs.push(textContent);
    if (schema?.properties?.concepts) {
      if (textContent.includes("LECCIÓN L001")) return JSON.stringify({ concepts: [
        { name: "Comprender el contexto", importance: "critical", definition: "Interpreta la situación antes de decidir.", application: "Permite diagnosticar.", sourceFragmentAliases: ["F001"] }
      ] });
      return JSON.stringify({ concepts: [
        { name: "Aplicar una decisión", importance: "high", definition: "Convierte el diagnóstico en acción.", application: "Permite resolver.", sourceFragmentAliases: ["F002"] },
        { name: "Comprobar consecuencias", importance: "medium", definition: "Verifica el efecto de la decisión.", application: "Permite ajustar.", sourceFragmentAliases: ["F002"] }
      ] });
    }
    if (schema?.properties?.bridges && schema?.properties?.antipatterns) {
      return JSON.stringify({
        bridges: [{ conceptAId: "C001", conceptBId: "C002", description: "El contexto orienta la aplicación y evita una decisión equivocada." }],
        antipatterns: [{ name: "Decidir sin contexto", erroneousBelief: "Cualquier acción rápida funciona.", technicalReality: "La acción debe responder al diagnóstico.", evaluationUse: "Crear una alternativa rápida pero desconectada.", conceptIds: ["C001", "C002"] }],
        rubric: {
          expert: { label: "Experto", description: "Integra diagnóstico, aplicación y consecuencia." },
          competent: { label: "Competente", description: "Resuelve con una conexión suficiente." },
          insufficient: { label: "Insuficiente", description: "Responde de forma genérica o contradictoria." }
        },
        transferContexts: [
          { label: "Salud comunitaria", description: "Una decisión de prevención local.", suitabilityReason: "Exige interpretar y actuar." },
          { label: "Deporte", description: "Una decisión táctica con consecuencias.", suitabilityReason: "Permite transferencia práctica." },
          { label: "Educación", description: "Una intervención de aula.", suitabilityReason: "Permite evaluar comprensión." }
        ]
      });
    }
    if (schema?.properties?.interactions?.items?.properties?.correctChoiceId && systemInstruction.includes("Síntesis de Parejas")) {
      const scenarioKey = systemInstruction.match(/scenarioKey=([^\s;]+)/)?.[1] || "deporte";
      return JSON.stringify({
        interactions: [
          { position: 1, title: "La decisión con seguimiento", stimulus: "Una entrenadora observa un cambio inesperado durante una práctica y debe decidir cómo intervenir sin confundir una señal aislada con el resultado final del equipo.", scenarioKey, choices: [{ id: "A", label: "Opción A", text: "Mantener la estrategia vigente, observar el resultado y valorar un ajuste al finalizar la práctica." }, { id: "B", label: "Opción B", text: "Aplicar un cambio inmediato, observar el resultado y mantenerlo si el ritmo parece mejorar." }], correctChoiceId: "A", prompt: "¿Qué alternativa responde mejor a la situación y por qué la otra falla según lo estudiado?", conceptIds: ["C001", "C002", "C003"], rubric: [{ id: "r1", label: "Elección", description: "Selecciona la alternativa sustentada.", weight: 0.4 }, { id: "r2", label: "Justificación", description: "Explica la falla de la alternativa.", weight: 0.6 }], referenceAnswerOutline: ["C001: revisa el contexto.", "C002: aplica una decisión coherente.", "C003: comprueba consecuencias."] }
        ]
      });
    }
    if (schema?.properties?.interactions?.items && !schema?.properties?.interactions?.items?.properties?.correctChoiceId) {
      const blueprintIds = [...systemInstruction.matchAll(/"blueprintId":"([^"]+)"/g)].map(match => match[1]);
      return JSON.stringify({
        interactions: blueprintIds.map((blueprintId, index) => ({
          position: index + 1,
          blueprintId,
          scenarioKey: "deporte",
          prompt: `Una encargada observa que las personas abandonan un recorrido antes de llegar al final. Debe elegir un cambio concreto para la situación ${index + 1} sin perder de vista lo que ocurre durante toda la experiencia. ¿Qué cambio harías y qué señal del caso usarías para justificar que es adecuado?`,
          conceptIds: ["C001", "C002", "C003"],
          rubric: [
            { id: "r1", label: "Aplicación", description: "Aplica los conocimientos al caso.", weight: 0.5 },
            { id: "r2", label: "Justificación", description: "Relaciona la decisión con una señal observable.", weight: 0.5 }
          ],
          referenceAnswerOutline: ["La decisión debe responder al contexto y comprobar su efecto."]
        }))
      });
    }
    if (schema?.properties?.interactions?.items?.properties?.correctChoiceId) {
      const scenarioKey = systemInstruction.match(/"transferContextKey":"([^"]+)"/)?.[1] || "deporte";
      return JSON.stringify({
        interactions: [
           { position: 1, blueprintId: "sma1-mil-1-1", title: "La decisión con seguimiento", stimulus: "Una entrenadora observa señales contradictorias durante una práctica. Debe elegir un ajuste para el resto del grupo y comprobar después si el cambio mejora el desempeño sin confundir un dato aislado.", scenarioKey, choices: [{ id: "A", label: "Opción A", text: "Seguir la señal más reciente y ajustar la práctica según ese aviso." }, { id: "B", label: "Opción B", text: "Comparar las señales del contexto y ajustar la práctica según la relación entre ellas." }, { id: "C", label: "Opción C", text: "Seguir la consecuencia más visible y mantener el ajuste que parezca mejorar el ritmo." }], choiceActions: [{ id: "A", actions: ["Seguir la señal más reciente y ajustar la práctica según ese aviso."] }, { id: "B", actions: ["Comparar las señales del contexto y ajustar la práctica según la relación entre ellas."] }, { id: "C", actions: ["Seguir la consecuencia más visible y mantener el ajuste que parezca mejorar el ritmo."] }], correctChoiceId: "B", prompt: "¿Qué debería hacer la entrenadora para elegir y comprobar el ajuste?", conceptIds: ["C001", "C002", "C003"], rubric: [{ id: "r1", label: "Elección", description: "Selecciona la alternativa sustentada.", weight: 0.4 }, { id: "r2", label: "Justificación", description: "Explica la relación entre la evidencia y la acción.", weight: 0.6 }], referenceAnswerOutline: ["sma1-mil-1-1", "C001: revisa el contexto.", "C002: aplica una decisión coherente.", "C003: comprueba consecuencias."] }
        ]
      });
    }
    if (schema?.properties?.criteria) {
      const evaluatedItems = systemInstruction.includes("Síntesis de Parejas")
        ? ["C001", "C002", "C003"]
        : ["C001", "C002"];
      const criterionIds = schema.properties.criteria.items?.properties?.criterionId?.enum || [];
      return JSON.stringify({
        criteria: criterionIds.map((criterionId: string) => {
          return {
            criterionId,
            status: "demonstrated",
            evidence: "La respuesta aplica el conocimiento y justifica la decisión con la evidencia del caso.",
            demonstratedCoverageItemIds: evaluatedItems,
            demonstratedCoverageBridgeIds: ["B001"]
          };
        }),
        strengths: "Integra los conocimientos.",
        gaps: "",
        feedback: "La decisión está bien justificada."
      });
    }
    return JSON.stringify({ verdict: "complete", score: 88, strengths: "Integra los conocimientos.", gaps: "Puede precisar una consecuencia.", feedback: "La decisión está bien justificada.", evaluatedCoverageIds: ["C001", "C002", "C003"] });
  }
};

const source = await loadSmaSourceBundle(repo, course.id, unit.id);
const master = await generateSmaUnitKnowledgeMaster(source, 1, { provider });
assert.equal(master.concepts.length, 3);
assert.equal(master.bridges.length, 1);
assert.ok(capturedInputs[0].includes("evidencia original de la lección"), "El texto original debe entrar al análisis inicial del Documento Maestro.");

const caseMethod = createIntegratedCaseMethod({ provider });
const pairMethod = createPairSynthesisMethod({ provider });
const registry = new SmaMethodRegistry();
registry.register(caseMethod);
registry.register(pairMethod);
assert.throws(() => registry.register(caseMethod), /ya está registrado/);

const firstSelection = selectSmaMethod(registry, { master, packageVersion: 1 });
assert.equal(firstSelection.method.manifest.id, "integrated_case");
const rotatedSelection = selectSmaMethod(registry, { master, packageVersion: 2, recentMethodIds: ["integrated_case"] });
assert.equal(rotatedSelection.method.manifest.id, "pair_synthesis");

const preparedCase = await caseMethod.prepare({ master, packageVersion: 1, sourceBundle: source });
assert.equal(preparedCase.coverage.uncoveredItemIds.length, 0);
assert.deepEqual(preparedCase.interactions[0].requiredLessonIds.sort(), ["lesson-a", "lesson-b"]);
assert.equal(preparedCase.interactions[0].choices, undefined);
assert.equal(preparedCase.interactions[0].correctChoiceId, undefined);
assert.ok(preparedCase.interactions[0].referenceAnswerOutline[0].startsWith("blueprintId:"));
assert.deepEqual(preparedCase.interactions[0].coverageBridgeIds, ["B001"]);
assert.ok(capturedInputs[3].includes("TEXTO ORIGINAL SECRETO"), "El generador del caso debe recibir el TXT original para conservar la calidad del laboratorio.");

const caseEvaluation = await caseMethod.evaluate({ master, packageVersion: 1, examContext: { caseTitle: preparedCase.caseTitle, caseNarrative: preparedCase.caseNarrative } }, { ...preparedCase.interactions[0], packageId: "package-case" }, "Primero revisaría el contexto, después aplicaría la decisión y mediría su efecto.");
assert.equal(caseEvaluation.score, 1);
assert.equal(caseEvaluation.criterionEvaluations?.length, preparedCase.interactions[0].rubric.length);
assert.equal(caseEvaluation.adaptiveNextAction, "complete");
assert.deepEqual(caseEvaluation.evaluatedCoverageItemIds, ["C001", "C002"]);
assert.ok(capturedInputs[4].includes(preparedCase.interactions[0].prompt), "El evaluador del caso debe recibir la pregunta completa exactamente como la vio el estudiante.");
assert.ok(!capturedInputs[4].includes("OPCIONES VISIBLES"), "El caso abierto no debe enviar opciones al evaluador.");
assert.ok(!capturedInputs[4].includes("OPCIÓN CORRECTA (PRIVADA)"), "El caso abierto no debe enviar una opción correcta privada.");

const preparedPair = await pairMethod.prepare({ master, packageVersion: 2, recentMethodIds: ["integrated_case"] });
assert.equal(preparedPair.coverage.uncoveredItemIds.length, 0);
assert.equal(preparedPair.interactions[0].choices?.length, 2);
assert.equal(preparedPair.interactions[0].correctChoiceId, "A");
assert.equal(preparedPair.interactions[0].referenceAnswerOutline[0], "correctChoiceId:A");
assert.ok(!capturedInputs[5].includes("evidencia original de la lección"), "Síntesis de Parejas no debe volver a recibir los TXT.");
const pairEvaluation = await pairMethod.evaluate({ master, packageVersion: 2 }, { ...preparedPair.interactions[0], packageId: "package-pair" }, "Elijo B porque primero interpreta el contexto y luego comprueba el efecto.");
assert.equal(pairEvaluation.verdict, "complete");
assert.equal(pairEvaluation.score, 1);
assert.equal(pairEvaluation.criterionEvaluations?.length, 2);
assert.equal(pairEvaluation.adaptiveNextAction, "complete");
assert.ok(capturedInputs[6].includes("OPCIÓN CORRECTA (PRIVADA): A"), "El evaluador de parejas debe recibir la respuesta correcta privada.");

console.log("OK: Documento Maestro reutilizable, casos abiertos, fuente TXT, rotación determinista, cobertura completa y evaluación protegida.");
