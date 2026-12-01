import { AIProviderRequestError } from "../knowledge/aiProviderRuntime";
import { createLessonAnalysisCheckpoint, type SavedAnalysisSteps } from "../knowledge/lessonAnalysisCheckpoint";
import { generateStudyActivityDraft } from "../study/studyActivityDraft";
import fs from "fs";
import path from "path";
import express from "express";
import {
  KnowledgeItem,
  CourseKnowledgeItem,
  KnowledgeRelation,
  StudyPackageAIResponse,
  StudyActivityAI,
  StudyActivity,
  StudyPackage,
  StudyPackageDeliveryState,
  Course,
  CourseUnit,
  Lesson,
  StudySession
} from "../../src/types";
import {
  validateStudyPackageAIResponse,
  calculateCoverage,
  getCompatibleKindsForType
} from "../study/studyPackageValidation";
import { selectStudySessionActivities } from "../study/studySessionSelector";
import { adaptStudyPackageToProcessedDocument } from "../../src/studyPackageAdapter";
import {
  StudyPackageGenerator,
  MockAIProvider,
  calculateLessonFingerprint,
  GENERATOR_VERSION,
  parseStudyPackageAIResponse
} from "../study/studyPackageGenerator";
import { CourseMutex } from "../data/coursePersistenceLock";
import { getActiveProvider } from "../knowledge/modelConfig";


// Colores para consola
const GREEN = "\x1b[32m";
const RED = "\x1b[31m";
const RESET = "\x1b[0m";
const YELLOW = "\x1b[33m";

function assert(condition: boolean, message: string) {
  if (!condition) {
    console.error(`${RED}[FALLÓ]${RESET} ${message}`);
    throw new Error(`Asertación fallida: ${message}`);
  }
  console.log(`${GREEN}[OK]${RESET} ${message}`);
}

/**
 * 17 KnowledgeItems de Prueba Sintéticos
 */
const mockKnowledgeItems: KnowledgeItem[] = [
  { id: "k-1", type: "concept", title: "Concepto 1", explanation: "Explicación C1", importance: "critical", scope: "general", sourceRefs: ["F001"] },
  { id: "k-2", type: "concept", title: "Concepto 2", explanation: "Explicación C2", importance: "critical", scope: "general", sourceRefs: ["F001"] },
  { id: "k-3", type: "subconcept", title: "Subconcepto 3", explanation: "Explicación S3", importance: "high", scope: "general", sourceRefs: ["F001"] },
  { id: "k-4", type: "definition", title: "Definición 4", explanation: "Explicación D4", importance: "high", scope: "general", sourceRefs: ["F002"] },
  { id: "k-5", type: "technical_term", title: "Término Técnico 5", explanation: "Explicación T5", importance: "medium", scope: "domain_specific", sourceRefs: ["F002"] },
  { id: "k-6", type: "technical_term", title: "Término Técnico 6", explanation: "Explicación T6", importance: "medium", scope: "domain_specific", sourceRefs: ["F002"] },
  { id: "k-7", type: "principle", title: "Principio 7", explanation: "Explicación P7", importance: "critical", scope: "general", sourceRefs: ["F003"] },
  { id: "k-8", type: "rule", title: "Regla 8", explanation: "Explicación R8", importance: "high", scope: "general", sourceRefs: ["F003"] },
  { id: "k-9", type: "method", title: "Método 9", explanation: "Explicación M9", importance: "medium", scope: "domain_specific", sourceRefs: ["F003"] },
  { id: "k-10", type: "process", title: "Proceso 10", explanation: "Explicación Pr10", importance: "critical", scope: "domain_specific", sourceRefs: ["F004"] },
  { id: "k-11", type: "process", title: "Proceso 11", explanation: "Explicación Pr11", importance: "high", scope: "domain_specific", sourceRefs: ["F004"] },
  { id: "k-12", type: "example", title: "Ejemplo 12", explanation: "Explicación Ej12", importance: "low", scope: "case_specific", sourceRefs: ["F004"] },
  { id: "k-13", type: "example", title: "Ejemplo 13", explanation: "Explicación Ej13", importance: "low", scope: "case_specific", sourceRefs: ["F005"] },
  { id: "k-14", type: "case_study", title: "Caso 14", explanation: "Explicación Ca14", importance: "medium", scope: "case_specific", sourceRefs: ["F005"] },
  { id: "k-15", type: "case_study", title: "Caso 15", explanation: "Explicación Ca15", importance: "critical", scope: "case_specific", sourceRefs: ["F005"] },
  { id: "k-16", type: "concept", title: "Concepto 16", explanation: "Explicación C16", importance: "low", scope: "general", sourceRefs: ["F006"] },
  { id: "k-17", type: "definition", title: "Definición 17", explanation: "Explicación D17", importance: "low", scope: "general", sourceRefs: ["F006"] }
];

const mockAliasesMap: Record<string, string> = {};
mockKnowledgeItems.forEach((item, index) => {
  mockAliasesMap[`K${String(index + 1).padStart(3, "0")}`] = item.id;
});

/**
 * AIResponse de Prueba Válida (que satisface todas las políticas de cobertura)
 */
const validAIResponse: StudyPackageAIResponse = {
  flashcards: [
    { kind: "flashcard", knowledgeAliases: ["K001"], difficulty: "medium", front: "Pregunta C1?", back: "Resp C1" },
    { kind: "flashcard", knowledgeAliases: ["K003"], difficulty: "easy", front: "Pregunta S3 Alt?", back: "Resp S3 Alt" }, // K003 es high, se practica dos veces
    { kind: "flashcard", knowledgeAliases: ["K002"], difficulty: "medium", front: "Pregunta C2?", back: "Resp C2" },
    { kind: "flashcard", knowledgeAliases: ["K003"], difficulty: "hard", front: "Pregunta S3?", back: "Resp S3" },
    { kind: "flashcard", knowledgeAliases: ["K004"], difficulty: "easy", front: "Pregunta D4?", back: "Resp D4" },
    { kind: "flashcard", knowledgeAliases: ["K009"], difficulty: "medium", front: "Pregunta M9?", back: "Resp M9" }, // K009 es medium (method), requiere al menos 1
    { kind: "flashcard", knowledgeAliases: ["K015"], difficulty: "medium", front: "Pregunta Ca15?", back: "Resp Ca15" } // Ca15 es critical, requiere quiz + flashcard
  ],
  quizzes: [
    { kind: "quiz", knowledgeAliases: ["K001"], difficulty: "medium", question: "Quiz C1?", options: ["a", "b", "c", "d"], correctIndex: 1, explanation: "Exp C1", topic: "C1" }, // K001 (critical) ahora tiene flashcard + quiz
    { kind: "quiz", knowledgeAliases: ["K007"], difficulty: "hard", question: "Quiz P7?", options: ["a", "b", "c", "d"], correctIndex: 2, explanation: "Exp P7", topic: "P7" },
    { kind: "quiz", knowledgeAliases: ["K008"], difficulty: "medium", question: "Quiz R8?", options: ["a", "b", "c", "d"], correctIndex: 0, explanation: "Exp R8", topic: "R8" },
    { kind: "quiz", knowledgeAliases: ["K010"], difficulty: "hard", question: "Quiz Pr10?", options: ["a", "b", "c", "d"], correctIndex: 3, explanation: "Exp Pr10", topic: "Pr10" },
    { kind: "quiz", knowledgeAliases: ["K011"], difficulty: "medium", question: "Quiz Pr11?", options: ["a", "b", "c", "d"], correctIndex: 2, explanation: "Exp Pr11", topic: "Pr11" },
    { kind: "quiz", knowledgeAliases: ["K014"], difficulty: "easy", question: "Quiz Ca14?", options: ["a", "b", "c", "d"], correctIndex: 0, explanation: "Exp Ca14", topic: "Ca14" },
    { kind: "quiz", knowledgeAliases: ["K015"], difficulty: "hard", question: "Quiz Ca15?", options: ["a", "b", "c", "d"], correctIndex: 1, explanation: "Exp Ca15", topic: "Ca15" } // Ca15 quiz
  ],
  matches: [
    { kind: "match", knowledgeAliases: ["K005"], difficulty: "medium", term: "Term T5", definition: "Def T5" },
    { kind: "match", knowledgeAliases: ["K008"], difficulty: "medium", term: "Term R8", definition: "Def R8" },
    { kind: "match", knowledgeAliases: ["K009"], difficulty: "medium", term: "Term M9", definition: "Def M9" }
  ],
  speedQuestions: [
    { kind: "speed", knowledgeAliases: ["K007"], difficulty: "medium", statement: "Afirmación P7?", isTrue: true, explanation: "Exp P7" }, // critical requiere 2
    { kind: "speed", knowledgeAliases: ["K010"], difficulty: "hard", statement: "Afirmación Pr10?", isTrue: false, explanation: "Exp Pr10" }, // critical requiere 2
    { kind: "speed", knowledgeAliases: ["K002"], difficulty: "easy", statement: "Afirmación C2?", isTrue: true, explanation: "Exp C2" } // K002 (concept) admite speed y requiere 2 prácticas
  ],
  clozeItems: [
    { kind: "cloze", knowledgeAliases: ["K006"], difficulty: "easy", sentenceWithBlank: "Término [BLANK] es...", targetWord: "T6", distractors: ["dist1", "dist2"], fullSentence: "Término T6 es..." },
    { kind: "cloze", knowledgeAliases: ["K010"], difficulty: "medium", sentenceWithBlank: "Proceso [BLANK] se aplica...", targetWord: "Pr10", distractors: ["dist1", "dist2"], fullSentence: "Proceso Pr10 se aplica..." },
    { kind: "cloze", knowledgeAliases: ["K011"], difficulty: "medium", sentenceWithBlank: "Proceso [BLANK] continúa...", targetWord: "Pr11", distractors: ["dist1", "dist2"], fullSentence: "Proceso Pr11 continúa..." }
  ]
};

// En la versión corregida, los ejemplos y casos siguen en la guía, pero no
// reciben alias ni actividades SRS propias. Esta respuesta representa el
// banco que la IA debe producir para el generador nuevo.
const masteryAliasByOldAlias = new Map<string, string>();
let nextMasteryAlias = 1;
mockKnowledgeItems.forEach((item, index) => {
  if (item.type === "example" || item.type === "case_study") return;
  masteryAliasByOldAlias.set(
    `K${String(index + 1).padStart(3, "0")}`,
    `K${String(nextMasteryAlias++).padStart(3, "0")}`
  );
});

function buildGeneratorAIResponse(): StudyPackageAIResponse {
  const response = JSON.parse(JSON.stringify(validAIResponse)) as StudyPackageAIResponse;
  const remap = <T extends StudyActivityAI>(activities: T[]): T[] => activities
    .map(activity => ({
      ...activity,
      knowledgeAliases: activity.knowledgeAliases
        .map(alias => masteryAliasByOldAlias.get(alias))
        .filter((alias): alias is string => Boolean(alias))
    }))
    .filter(activity => activity.knowledgeAliases.length > 0) as T[];
  response.flashcards = remap(response.flashcards);
  response.quizzes = remap(response.quizzes);
  response.matches = remap(response.matches);
  response.speedQuestions = remap(response.speedQuestions);
  response.clozeItems = remap(response.clozeItems);
  return response;
}

async function runTests() {

  const denseItems = Array.from({ length: 26 }, (_, i) => ({ ...mockKnowledgeItems[0], id: `dense-${i}` }));
  const denseAliases = Object.fromEntries(denseItems.map((item, i) => [`D${i}`, item.id]));
  const sizes: number[] = [];
  const batched = await generateStudyActivityDraft({
    items: denseItems, aliases: denseAliases, instructions: "", schema: {},
    prompt: items => JSON.stringify(items.map(item => item.id)),
    parse: parseStudyPackageAIResponse, coverageErrors: () => [],
    provider: { async analyze(text) {
      const ids = JSON.parse(text) as string[];
      sizes.push(ids.length);
      return JSON.stringify({
        flashcards: ids.map(id => ({
          kind: "flashcard", knowledgeAliases: [Object.keys(denseAliases).find(alias => denseAliases[alias] === id)],
          difficulty: "easy", front: `Pregunta de ${id}`, back: `Respuesta de ${id}`
        })),
        quizzes: [], matches: [], speedQuestions: [], clozeItems: []
      });
    } }
  });
  assert(sizes.join(",") === "8,8,8,2" && batched.flashcards.length === 26,
    "Un banco de 26 objetivos empieza con solicitudes pequeñas y conserva todos los objetivos.");

  const groupItems = mockKnowledgeItems.slice(0, 4);
  const calls: number[] = [];
  const signal = new AbortController().signal;
  let savedSteps: SavedAnalysisSteps = {};
  let interrupt = true;
  const resumeDraft = () => generateStudyActivityDraft({
    items: groupItems, aliases: mockAliasesMap, instructions: "", schema: {},
    prompt: items => JSON.stringify(items.map(item => item.id)),
    parse: parseStudyPackageAIResponse, coverageErrors: () => [], signal,
    checkpoint: createLessonAnalysisCheckpoint(
      structuredClone(savedSteps), async steps => { savedSteps = structuredClone(steps); }, signal
    ),
    provider: { async analyze(text) {
      const ids = JSON.parse(text) as string[];
      calls.push(ids.length);
      if (ids.length === 4) throw new AIProviderRequestError("Salida cortada.", undefined, true);
      if (interrupt && ids.includes("k-3")) throw new AIProviderRequestError("Interrumpido.", 402);
      return JSON.stringify({
        flashcards: ids.map(id => ({
          kind: "flashcard", knowledgeAliases: [Object.keys(mockAliasesMap).find(alias => mockAliasesMap[alias] === id)],
          difficulty: "easy", front: `Pregunta de ${id}`, back: `Respuesta de ${id}`
        })),
        quizzes: [], matches: [], speedQuestions: [], clozeItems: []
      });
    } }
  });
  try { await resumeDraft(); throw new Error("La prueba debía interrumpirse."); }
  catch (error) {
    if (!(error instanceof AIProviderRequestError) || error.status !== 402) throw error;
  }
  assert(calls.join(",") === "4,2,2", "Una salida truncada divide el banco antes de pedir otra respuesta grande.");
  calls.length = 0;
  interrupt = false;
  const resumedDraft = await resumeDraft();
  assert(calls.join(",") === "2" && resumedDraft.flashcards.length === 4,
    "Después de un reinicio solo se genera el bloque pendiente y se recupera el banco completo.");


  console.log("=== INICIANDO SUITE DE PRUEBAS DE STUDY PACKAGE (FASE 7 ETAPAS 1-4) ===");

  try {
    // -------------------------------------------------------------------------
    // Prueba 1: Validación Determinista Estructural y Payloads
    // -------------------------------------------------------------------------
    console.log("\n--- Prueba 1: Validación Estructural y de Payloads ---");
    
    // Validar respuesta correcta
    const resValida = validateStudyPackageAIResponse(validAIResponse, mockKnowledgeItems, mockAliasesMap);
    assert(resValida.isValid, "La AIResponse válida pasó la validación estructural.");

    // Caso incorrecto: Quiz con 3 opciones
    const invalidQuizResponse: StudyPackageAIResponse = {
      ...validAIResponse,
      quizzes: [
        {
          kind: "quiz",
          knowledgeAliases: ["K002"],
          difficulty: "medium",
          question: "Quiz fallido?",
          options: ["a", "b", "c"], // faltan opciones
          correctIndex: 0,
          explanation: "ex",
          topic: "t"
        }
      ]
    };
    const resInvalidQuiz = validateStudyPackageAIResponse(invalidQuizResponse, mockKnowledgeItems, mockAliasesMap);
    assert(!resInvalidQuiz.isValid && resInvalidQuiz.errors.some(e => e.includes("options")), "Rechazó Quiz con número incorrecto de opciones.");

    // Caso incorrecto: Cloze sin [BLANK]
    const invalidClozeResponse: StudyPackageAIResponse = {
      ...validAIResponse,
      clozeItems: [
        {
          kind: "cloze",
          knowledgeAliases: ["K006"],
          difficulty: "easy",
          sentenceWithBlank: "Oración sin la etiqueta de blank.",
          targetWord: "T6",
          distractors: ["d"],
          fullSentence: "Oración sin la etiqueta de blank."
        }
      ]
    };
    const resInvalidCloze = validateStudyPackageAIResponse(invalidClozeResponse, mockKnowledgeItems, mockAliasesMap);
    assert(!resInvalidCloze.isValid && resInvalidCloze.errors.some(e => e.includes("sentenceWithBlank")), "Rechazó Cloze sin la etiqueta '[BLANK]'.");

    // -------------------------------------------------------------------------
    // Prueba 2: Validación de Compatibilidad del Tipo de Conocimiento -> Herramienta
    // -------------------------------------------------------------------------
    console.log("\n--- Prueba 2: Validación de Compatibilidad Conocimiento -> Herramienta ---");
    
    // Un Proceso esencial puede recibir Match: el modo usa su título y
    // explicación, y la rotación decide cuándo mostrarlo.
    const multimodalResponse: StudyPackageAIResponse = {
      ...validAIResponse,
      matches: [
        { kind: "match", knowledgeAliases: ["K010"], difficulty: "medium", term: "Proceso 10", definition: "Def" } // K010 es un process
      ]
    };
    const resMultimodal = validateStudyPackageAIResponse(multimodalResponse, mockKnowledgeItems, mockAliasesMap);
    assert(resMultimodal.isValid, "Aceptó Match para un conocimiento esencial de tipo Process.");

    // -------------------------------------------------------------------------
    // Prueba 3: Generación del Paquete (Mocking) y Cobertura Válida
    // -------------------------------------------------------------------------
    console.log("\n--- Prueba 3: Generación de Paquete y Cobertura Válida ---");

    const mockProvider = new MockAIProvider(buildGeneratorAIResponse());
    const generator = new StudyPackageGenerator(mockProvider, "google/gemini-3.6-flash");

    const fingerprintOriginal = calculateLessonFingerprint(mockKnowledgeItems, [], [], GENERATOR_VERSION);
    
    const pckg = await generator.generate(
      "course-123",
      "lesson-456",
      mockKnowledgeItems,
      [],
      [],
      fingerprintOriginal
    );

    assert(Boolean(mockProvider.lastSchema?.properties?.flashcards), "El generador envía al proveedor el esquema de actividades.");
    const parsedWrappedResponse = parseStudyPackageAIResponse(`Texto previo\n\`\`\`json\n${JSON.stringify(buildGeneratorAIResponse())}\n\`\`\``);
    assert(Array.isArray(parsedWrappedResponse.flashcards), "Acepta una respuesta JSON envuelta sin alterar sus actividades.");

    if (pckg.status !== "ready") {
      console.log("Error de generación obtenido:", pckg.errorMessage);
      console.log("Cobertura de items importantes faltantes:", pckg.coverage.importantUncoveredKnowledgeItemIds);
      console.log("Detalle por item de cobertura:", JSON.stringify(pckg.coverage.byKnowledgeItem, null, 2));
    }
    assert(pckg.status === "ready", "El paquete se generó y validó exitosamente con estado 'ready'.");
    assert(pckg.guideEntries.length === 17, "La guía (guideEntries) contiene los 17 KnowledgeItems de la lección.");
    assert(Object.keys(pckg.coverage.byKnowledgeItem).length === 13, "El desglose de cobertura solo cuenta los 13 conocimientos principales.");
    assert(pckg.coverage.totalKnowledgeItemIds.length === 13, "Los ejemplos y casos quedan fuera de los objetivos SRS, pero siguen en la guía.");
    
    // Verificar que los criticals/highs/mediums tengan coberturas válidas
    assert(pckg.coverage.importantUncoveredKnowledgeItemIds.length === 0, "No hay ningún conocimiento importante sin cobertura práctica.");

    // -------------------------------------------------------------------------
    // Prueba 4: Reparación determinista de cobertura pedagógica importante
    // -------------------------------------------------------------------------
    console.log("\n--- Prueba 4: Reparación de Cobertura en Elementos Importantes ---");

    // Quitar del mock las actividades que practican K007 (Principio 7 - critical)
    const incompleteAIResponse: StudyPackageAIResponse = {
      ...buildGeneratorAIResponse(),
      quizzes: buildGeneratorAIResponse().quizzes.filter(q => !q.knowledgeAliases.includes("K007")),
      speedQuestions: buildGeneratorAIResponse().speedQuestions.filter(s => !s.knowledgeAliases.includes("K007"))
    };

    const mockProviderIncomplete = new MockAIProvider(incompleteAIResponse);
    const generatorIncomplete = new StudyPackageGenerator(mockProviderIncomplete, "google/gemini-3.6-flash");

    const pckgIncomplete = await generatorIncomplete.generate(
      "course-123",
      "lesson-456",
      mockKnowledgeItems,
      [],
      [],
      fingerprintOriginal
    );

    assert(pckgIncomplete.status === "ready", "El generador reparó la omisión pedagógica y dejó el paquete listo.");
    assert(!pckgIncomplete.coverage.importantUncoveredKnowledgeItemIds.includes("k-7"), "La reparación cubrió correctamente el conocimiento crítico k-7.");
    assert(pckgIncomplete.activities.some(activity => activity.id.includes("coverage-") && activity.knowledgeItemIds.includes("k-7")), "La reparación creó una práctica trazable para k-7.");

    // -------------------------------------------------------------------------
    // Prueba 5: Cálculo del Fingerprint Canónico e Invalidación
    // -------------------------------------------------------------------------
    console.log("\n--- Prueba 5: Fingerprint Canónico e Invalidación (stale) ---");

    // Fingerprint base
    const fp1 = calculateLessonFingerprint(mockKnowledgeItems, [], [], GENERATOR_VERSION);
    
    // Modificar la explicación de uno
    const modifiedItemsEx: KnowledgeItem[] = mockKnowledgeItems.map(item => 
      item.id === "k-1" ? { ...item, explanation: "Explicación modificada de C1" } : item
    );
    const fp2 = calculateLessonFingerprint(modifiedItemsEx, [], [], GENERATOR_VERSION);
    assert(fp1 !== fp2, "El fingerprint cambia al modificar la explicación de un KnowledgeItem.");

    // Modificar sourceRefs
    const modifiedItemsRefs: KnowledgeItem[] = mockKnowledgeItems.map(item => 
      item.id === "k-1" ? { ...item, sourceRefs: ["F001", "F007"] } : item
    );
    const fp3 = calculateLessonFingerprint(modifiedItemsRefs, [], [], GENERATOR_VERSION);
    assert(fp1 !== fp3, "El fingerprint cambia al modificar los sourceRefs de un KnowledgeItem.");

    // Comprobación de estabilidad canónica (alterar orden no debe alterar hash)
    const reversedItems = [...mockKnowledgeItems].reverse();
    const fpReversed = calculateLessonFingerprint(reversedItems, [], [], GENERATOR_VERSION);
    assert(fp1 === fpReversed, "La serialización es canónica: alterar el orden de los elementos no modifica el fingerprint.");

    // -------------------------------------------------------------------------
    // -------------------------------------------------------------------------
    // Prueba 6: Selección de Sesión y Rotación (Etapa 5)
    // -------------------------------------------------------------------------
    console.log("\n--- Prueba 6: Selección de Sesión por Cuotas Separadas por Tipo (StudySessionSelector) ---");

    // 6.1: Paquete completo con al menos 5 actividades de cada tipo (máximo 5 por tipo, total 25)
    const activities25: StudyActivity[] = [];
    const kinds: Array<StudyActivity["kind"]> = ["flashcard", "quiz", "match", "speed", "cloze"];
    kinds.forEach(k => {
      for (let i = 1; i <= 6; i++) {
        activities25.push({
          id: `act-25-${k}-${i}`,
          tool: k === "flashcard" ? "flashcards" : k === "quiz" ? "quiz" : "arcade",
          kind: k,
          difficulty: "medium",
          knowledgeItemIds: ["k-1", "k-2"],
          ...(k === "flashcard" ? { front: `F-${i}`, back: `B-${i}` } : {}),
          ...(k === "quiz" ? { question: `Q-${i}?`, options: ["a", "b", "c", "d"], correctIndex: 0, explanation: `E-${i}`, topic: "T" } : {}),
          ...(k === "match" ? { term: `Term-${i}`, definition: `Def-${i}` } : {}),
          ...(k === "speed" ? { statement: `Stmt-${i}`, isTrue: true, explanation: `Exp-${i}` } : {}),
          ...(k === "cloze" ? { sentenceWithBlank: `Sent [BLANK] ${i}`, targetWord: `W${i}`, distractors: ["d1", "d2"], fullSentence: `Sent W${i} ${i}` } : {})
        } as StudyActivity);
      }
    });

    const package25: StudyPackage = {
      ...pckg,
      id: "package-25-test",
      activities: activities25
    };

    let dState25: StudyPackageDeliveryState = {
      packageId: package25.id,
      lessonId: "lesson-456",
      sequence: 0,
      deliveredActivityIds: [],
      activityExposureCount: {},
      knowledgeExposureCount: {},
      updatedAt: new Date().toISOString()
    };

    const result25 = selectStudySessionActivities(package25, dState25, 5);
    assert(result25.selectedActivities.length === 25, "La sesión con banco completo seleccionó exactamente 25 actividades (5 por tipo).");

    // Verificar cuotas individuales
    const countFlashcards = result25.selectedActivities.filter(a => a.kind === "flashcard").length;
    const countQuizzes = result25.selectedActivities.filter(a => a.kind === "quiz").length;
    const countMatches = result25.selectedActivities.filter(a => a.kind === "match").length;
    const countSpeed = result25.selectedActivities.filter(a => a.kind === "speed").length;
    const countCloze = result25.selectedActivities.filter(a => a.kind === "cloze").length;
    assert(countFlashcards === 5, "Seleccionó exactamente 5 flashcards.");
    assert(countQuizzes === 5, "Seleccionó exactamente 5 quizzes.");
    assert(countMatches === 5, "Seleccionó exactamente 5 matches.");
    assert(countSpeed === 5, "Seleccionó exactamente 5 speed questions.");
    assert(countCloze === 5, "Seleccionó exactamente 5 cloze items.");

    // Verificar ausencia de IDs duplicados
    const uniqueIds25 = new Set(result25.selectedActivities.map(a => a.id));
    assert(uniqueIds25.size === 25, "Ausencia de IDs duplicados en la sesión de 25 actividades.");
    assert(result25.selectedKnowledgeItemIds.includes("k-1") && result25.selectedKnowledgeItemIds.includes("k-2"), "Conserva los conocimientos seleccionados.");

    // 6.2: Fallback Seguro con cuotas parciales (ejemplo 19 actividades: 5 Flash, 5 Quiz, 2 Match, 5 Speed, 2 Cloze)
    const activities19: StudyActivity[] = [
      ...activities25.filter(a => a.kind === "flashcard").slice(0, 5),
      ...activities25.filter(a => a.kind === "quiz").slice(0, 5),
      ...activities25.filter(a => a.kind === "match").slice(0, 2), // solo 2 match
      ...activities25.filter(a => a.kind === "speed").slice(0, 5),
      ...activities25.filter(a => a.kind === "cloze").slice(0, 2)  // solo 2 cloze
    ];
    const package19: StudyPackage = {
      ...pckg,
      id: "package-19-test",
      activities: activities19
    };
    const dState19: StudyPackageDeliveryState = {
      packageId: package19.id,
      lessonId: "lesson-456",
      sequence: 0,
      deliveredActivityIds: [],
      activityExposureCount: {},
      knowledgeExposureCount: {},
      updatedAt: new Date().toISOString()
    };
    const result19 = selectStudySessionActivities(package19, dState19, 5);
    assert(result19.selectedActivities.length === 19, "Fallback seguro: Banco con 19 actividades (2 Match y 2 Cloze) entrega sesión de 19 sin error.");
    assert(result19.selectedActivities.filter(a => a.kind === "match").length === 2, "Entrega las 2 actividades Match disponibles sin inventar ni rellenar.");
    assert(result19.selectedActivities.filter(a => a.kind === "cloze").length === 2, "Entrega las 2 actividades Cloze disponibles sin inventar ni rellenar.");

    // 6.3: Fallback con 0 actividades de un tipo (ej. 2 Match y 0 Cloze)
    const activitiesNoCloze: StudyActivity[] = [
      ...activities25.filter(a => a.kind === "flashcard").slice(0, 5),
      ...activities25.filter(a => a.kind === "quiz").slice(0, 5),
      ...activities25.filter(a => a.kind === "match").slice(0, 2),
      ...activities25.filter(a => a.kind === "speed").slice(0, 5)
      // 0 cloze
    ];
    const packageNoCloze: StudyPackage = {
      ...pckg,
      id: "package-nocloze-test",
      activities: activitiesNoCloze
    };
    const resultNoCloze = selectStudySessionActivities(packageNoCloze, dState19, 5);
    assert(resultNoCloze.selectedActivities.length === 17, "La ausencia total de Cloze no bloquea la sesión y entrega 17 actividades.");
    assert(resultNoCloze.selectedActivities.filter(a => a.kind === "cloze").length === 0, "Cloze tiene 0 actividades en la sesión sin provocar fallo.");

    // 6.4: Paquete vacío sin actividades
    const packageEmpty: StudyPackage = {
      ...pckg,
      id: "package-empty-test",
      activities: []
    };
    const resultEmpty = selectStudySessionActivities(packageEmpty, dState19, 5);
    assert(resultEmpty.selectedActivities.length === 0 && resultEmpty.selectedKnowledgeItemIds.length === 0, "Paquete sin actividades devuelve resultado vacío de forma controlada.");

    // 6.5: Rotación independiente por tipo cuando un tipo ya fue entregado
    const dStateRotacion: StudyPackageDeliveryState = {
      packageId: package25.id,
      lessonId: "lesson-456",
      sequence: 1,
      deliveredActivityIds: [
        "act-25-flashcard-1", "act-25-flashcard-2", "act-25-flashcard-3", "act-25-flashcard-4", "act-25-flashcard-5", "act-25-flashcard-6" // todas las flashcards entregadas
      ],
      activityExposureCount: {
        "act-25-flashcard-1": 1, // menor exposición
        "act-25-flashcard-2": 1, // menor exposición
        "act-25-flashcard-3": 10,
        "act-25-flashcard-4": 10,
        "act-25-flashcard-5": 10,
        "act-25-flashcard-6": 10
      },
      knowledgeExposureCount: {},
      updatedAt: new Date().toISOString()
    };
    const resultRotacion = selectStudySessionActivities(package25, dStateRotacion, 2);
    const flashRotadas = resultRotacion.selectedActivities.filter(a => a.kind === "flashcard");
    assert(flashRotadas.length === 2, "Rotación por tipo: Si todas las flashcards fueron entregadas, selecciona 2 por menor exposición.");
    assert(flashRotadas.some(a => a.id === "act-25-flashcard-1") && flashRotadas.some(a => a.id === "act-25-flashcard-2"), "Priorizó las flashcards con menor exposición previa.");

    // 6.6: Desempate Estable / Determinista
    const testStateCopy = JSON.parse(JSON.stringify(dState25));
    const resultCopy = selectStudySessionActivities(package25, testStateCopy, 5);
    const ids1 = result25.selectedActivities.map(a => a.id).join(",");
    const idsCopy = resultCopy.selectedActivities.map(a => a.id).join(",");
    assert(ids1 === idsCopy, "Desempate estable: Mismo paquete y mismo estado de entrega producen exactamente la misma selección.");

    // -------------------------------------------------------------------------
    // Prueba 7: Concurrencia y Locks (Mutex de Curso)
    // -------------------------------------------------------------------------
    console.log("\n--- Prueba 7: Concurrencia y Mutex por Curso ---");

    const activeOperations: string[] = [];
    const executionTrace: string[] = [];

    const simulatedTask = async (id: number, delayMs: number) => {
      await CourseMutex.run("course-ABC", async () => {
        executionTrace.push(`start-${id}`);
        activeOperations.push(`op-${id}`);
        
        // Confirmar que no hay otras operaciones activas bajo el mismo lock
        assert(activeOperations.length === 1, `Mutex funciona: la operación ${id} está corriendo sola bajo el lock.`);
        
        await new Promise(resolve => setTimeout(resolve, delayMs));
        
        activeOperations.pop();
        executionTrace.push(`end-${id}`);
      });
    };

    // Lanzar dos tareas concurrentes sobre el mismo curso
    await Promise.all([
      simulatedTask(1, 100),
      simulatedTask(2, 50)
    ]);

    assert(
      executionTrace[0] === "start-1" &&
      executionTrace[1] === "end-1" &&
      executionTrace[2] === "start-2" &&
      executionTrace[3] === "end-2",
      "Las llamadas concurrentes fueron secuencializadas perfectamente por el CourseMutex."
    );

    console.log(`\n${GREEN}=== TODAS LAS PRUEBAS PURAS DE FASE 7 (ETAPAS 1-4) PASARON CON ÉXITO ===${RESET}`);

    // -------------------------------------------------------------------------
    // Prueba 8: Generación Determinista con Contexto Limitado
    // -------------------------------------------------------------------------
    console.log("\n--- Prueba 8: Generación Determinista con Contexto Limitado ---");
    const mockContextItems: CourseKnowledgeItem[] = [
      { id: "ck-1", courseId: "course-123", type: "concept", title: "Contexto 1", explanation: "Explicación C1", importance: "medium", scope: "domain_specific", evidence: [] }
    ];
    const mockRelations: KnowledgeRelation[] = [
      { id: "rel-1", courseId: "course-123", sourceItemId: "ck-1", targetItemId: "k-1", relationType: "continues", description: "Relación de prueba" }
    ];

    const fpWithContext = calculateLessonFingerprint(mockKnowledgeItems, mockContextItems, mockRelations, GENERATOR_VERSION);
    assert(fpWithContext !== fingerprintOriginal, "El fingerprint cambia al incluir contexto directo de CourseKnowledge.");

    const generatorWithContext = new StudyPackageGenerator(mockProvider, "google/gemini-3.6-flash");
    const pkgWithContext = await generatorWithContext.generate(
      "course-123",
      "lesson-456",
      mockKnowledgeItems,
      mockContextItems,
      mockRelations,
      fpWithContext
    );

    assert(pkgWithContext.sourceKnowledgeFingerprint === fpWithContext, "El fingerprint guardado en el paquete coincide con el fingerprint calculado con contexto.");
    assert(pkgWithContext.provider === getActiveProvider(), "El contrato persistido del proveedor coincide con el proveedor activo.");

    // -------------------------------------------------------------------------
    // Prueba 9: Pruebas de Rutas Express y Persistencia Real (Etapa 4)
    // -------------------------------------------------------------------------
    // -------------------------------------------------------------------------
    // Prueba 10: Pruebas del Adaptador UI (Etapa 6)
    // -------------------------------------------------------------------------
    console.log("\n--- Prueba 10: Pruebas del Adaptador UI (src/studyPackageAdapter.ts) ---");

    const adapterLesson: Lesson = {
      id: "lesson-test-1",
      unitId: "unit-1",
      title: "Título de la lección",
      summary: "Este es el resumen de la lección de prueba. Contiene exactamente trece palabras para evaluar estimado.",
      order: 1,
      knowledgeItems: []
    };

    const adapterPackage: StudyPackage = {
      id: "pkg-adapter-123",
      courseId: "course-123",
      lessonId: adapterLesson.id,
      generatorVersion: GENERATOR_VERSION,
      provider: "openrouter",
      model: "google/gemini",
      sourceKnowledgeFingerprint: "fp",
      status: "ready",
      generatedAt: "2026-08-14T00:00:00Z",
      updatedAt: "2026-08-14T00:00:00Z",
      guideEntries: [
        { knowledgeItemId: "k-crit", importance: "critical", title: "C1", explanation: "E1", type: "concept", scope: "general", sourceRefs: [] },
        { knowledgeItemId: "k-high", importance: "high", title: "C2", explanation: "E2", type: "concept", scope: "general", sourceRefs: [] },
        { knowledgeItemId: "k-med", importance: "medium", title: "C3", explanation: "E3", type: "concept", scope: "general", sourceRefs: [] },
        { knowledgeItemId: "k-low", importance: "low", title: "C4", explanation: "E4", type: "concept", scope: "general", sourceRefs: [] },
        { knowledgeItemId: "k-5", importance: "medium", title: "C5", explanation: "E5", type: "concept", scope: "general", sourceRefs: [] },
        { knowledgeItemId: "k-6", importance: "medium", title: "C6", explanation: "E6", type: "concept", scope: "general", sourceRefs: [] },
        { knowledgeItemId: "k-7", importance: "medium", title: "C7", explanation: "E7", type: "concept", scope: "general", sourceRefs: [] },
        { knowledgeItemId: "k-8", importance: "medium", title: "C8", explanation: "E8", type: "concept", scope: "general", sourceRefs: [] },
        { knowledgeItemId: "k-9", importance: "medium", title: "C9", explanation: "E9", type: "concept", scope: "general", sourceRefs: [] },
        { knowledgeItemId: "k-10", importance: "medium", title: "C10", explanation: "E10", type: "concept", scope: "general", sourceRefs: [] },
        { knowledgeItemId: "k-11", importance: "medium", title: "C11", explanation: "E11", type: "concept", scope: "general", sourceRefs: [] },
        { knowledgeItemId: "k-12", importance: "medium", title: "C12", explanation: "E12", type: "concept", scope: "general", sourceRefs: [] },
        { knowledgeItemId: "k-13", importance: "medium", title: "C13", explanation: "E13", type: "concept", scope: "general", sourceRefs: [] },
        { knowledgeItemId: "k-14", importance: "medium", title: "C14", explanation: "E14", type: "concept", scope: "general", sourceRefs: [] },
        { knowledgeItemId: "k-15", importance: "medium", title: "C15", explanation: "E15", type: "concept", scope: "general", sourceRefs: [] },
        { knowledgeItemId: "k-16", importance: "medium", title: "C16", explanation: "E16", type: "concept", scope: "general", sourceRefs: [] },
        { knowledgeItemId: "k-17", importance: "medium", title: "C17", explanation: "E17", type: "concept", scope: "general", sourceRefs: [] }
      ],
      coverage: {
        totalKnowledgeItemIds: ["k-crit", "k-high", "k-med", "k-low", "k-5", "k-6", "k-7", "k-8", "k-9", "k-10", "k-11", "k-12", "k-13", "k-14", "k-15", "k-16", "k-17"],
        guideCoveredKnowledgeItemIds: ["k-crit", "k-high", "k-med", "k-low", "k-5", "k-6", "k-7", "k-8", "k-9", "k-10", "k-11", "k-12", "k-13", "k-14", "k-15", "k-16", "k-17"],
        practiceCoveredKnowledgeItemIds: ["k-crit"],
        practiceUncoveredKnowledgeItemIds: ["k-high", "k-med", "k-low", "k-5", "k-6", "k-7", "k-8", "k-9", "k-10", "k-11", "k-12", "k-13", "k-14", "k-15", "k-16", "k-17"],
        importantUncoveredKnowledgeItemIds: [],
        byKnowledgeItem: {},
        byTool: { flashcards: [], quiz: [], arcadeMatch: [], arcadeSpeed: [], arcadeCloze: [] }
      },
      activities: [
        { id: "act-fc-1", tool: "flashcards", kind: "flashcard", difficulty: "easy", knowledgeItemIds: ["k-crit"], front: "F1", back: "B1" },
        { id: "act-qz-1", tool: "quiz", kind: "quiz", difficulty: "medium", knowledgeItemIds: ["k-high"], question: "Q1", options: ["O1", "O2", "O3", "O4"], correctIndex: 0, explanation: "Exp1", topic: "T1" },
        { id: "act-mt-1", tool: "arcade", kind: "match", difficulty: "medium", knowledgeItemIds: ["k-med"], term: "T1", definition: "D1" },
        { id: "act-sp-1", tool: "arcade", kind: "speed", difficulty: "hard", knowledgeItemIds: ["k-low"], statement: "S1", isTrue: true, explanation: "Exp2" },
        { id: "act-cl-1", tool: "arcade", kind: "cloze", difficulty: "medium", knowledgeItemIds: ["k-crit"], sentenceWithBlank: "[BLANK]", targetWord: "W1", distractors: ["D1"], fullSentence: "S1" }
      ]
    };

    const adapterSession: StudySession = {
      id: "session-adapter-789",
      packageId: adapterPackage.id,
      sequence: 1,
      activityIds: ["act-fc-1", "act-qz-1", "act-mt-1", "act-sp-1", "act-cl-1"],
      selectedKnowledgeItemIds: ["k-crit", "k-high", "k-med", "k-low"],
      uncoveredKnowledgeItemIds: [],
      createdAt: "2026-08-14T00:05:00Z"
    };

    const adaptedDoc = adaptStudyPackageToProcessedDocument(adapterLesson, adapterPackage, adapterSession);

    // Verificaciones
    assert(adaptedDoc.id === adapterLesson.id, "ID del documento mapeado correctamente.");
    assert(adaptedDoc.title === adapterLesson.title, "Título mapeado correctamente.");
    assert(adaptedDoc.keyConcepts.length === 17, "Los 17 guideEntries aparecen en keyConcepts.");

    const withExtraReading = adaptStudyPackageToProcessedDocument(adapterLesson, {
      ...adapterPackage,
      guideEntries: [
        { ...adapterPackage.guideEntries[0], learningRole: "essential" },
        {
          ...adapterPackage.guideEntries[1], type: "example", learningRole: "support",
          masteryTargetKnowledgeItemIds: ["detalle-que-ya-no-es-objetivo"]
        }
      ]
    }, adapterSession);
    const orphan = withExtraReading.keyConcepts.find(concept =>
      concept.knowledgeItemIds?.includes(adapterPackage.guideEntries[1].knowledgeItemId)
    );
    assert(orphan?.isSupport === true, "El ejemplo sin enlace válido sigue visible como lectura complementaria.");

    // Mapeo de importancia
    assert(adaptedDoc.keyConcepts[0].importance === "alta", "Importancia 'critical' se convirtió a 'alta'.");
    assert(adaptedDoc.keyConcepts[1].importance === "alta", "Importancia 'high' se convirtió a 'alta'.");
    assert(adaptedDoc.keyConcepts[2].importance === "media", "Importancia 'medium' se convirtió a 'media'.");
    assert(adaptedDoc.keyConcepts[3].importance === "normal", "Importancia 'low' se convirtió a 'normal'.");

    // Mapeo de actividades y orden
    assert(adaptedDoc.flashcards.length === 1 && adaptedDoc.flashcards[0].id === "act-fc-1", "Mapeo de Flashcard correcto.");
    assert(adaptedDoc.flashcards[0].difficulty === "fácil", "Dificultad de flashcard 'easy' se convirtió a 'fácil'.");
    assert(adaptedDoc.quizQuestions.length === 1 && adaptedDoc.quizQuestions[0].id === "act-qz-1", "Mapeo de Quiz correcto.");
    assert(adaptedDoc.matchPairs.length === 1 && adaptedDoc.matchPairs[0].id === "act-mt-1", "Mapeo de Match correcto.");
    assert(adaptedDoc.speedQuestions.length === 1 && adaptedDoc.speedQuestions[0].id === "act-sp-1", "Mapeo de Speed correcto.");
    assert(adaptedDoc.clozeItems.length === 1 && adaptedDoc.clozeItems[0].id === "act-cl-1", "Mapeo de Cloze correcto.");

    // Campos requeridos
    assert(adaptedDoc.packageId === adapterPackage.id, "Campo packageId mapeado correctamente.");
    assert(adaptedDoc.sessionId === adapterSession.id, "Campo sessionId mapeado correctamente.");
    assert(adaptedDoc.estimatedReadingMinutes === 1, "estimatedReadingMinutes calculado correctamente.");
    assert(adaptedDoc.wordCount === 16, "wordCount calculado correctamente.");
    assert(adaptedDoc.chunks.length === 1 && adaptedDoc.chunks[0].text === adapterLesson.summary, "chunks contienen el resumen de la lección.");

    // Error explícito por actividad inexistente en sesión
    const invalidSession: StudySession = {
      ...adapterSession,
      activityIds: ["act-fc-1", "act-inexistente-999"]
    };
    let didThrow = false;
    try {
      adaptStudyPackageToProcessedDocument(adapterLesson, adapterPackage, invalidSession);
    } catch (e: any) {
      didThrow = true;
      assert(e.message.includes("Actividad de sesión no encontrada"), "Lanza un error explícito si una actividad de la sesión no existe en el paquete.");
    }
    assert(didThrow, "El adaptador falló de manera explícita ante un ID de actividad inválido en la sesión.");

    // Adaptador con sesión de 25 actividades
    const adapterSession25: StudySession = {
      id: "session-25-adapter",
      packageId: package25.id,
      sequence: 1,
      activityIds: result25.selectedActivities.map(a => a.id),
      selectedKnowledgeItemIds: result25.selectedKnowledgeItemIds,
      uncoveredKnowledgeItemIds: [],
      createdAt: new Date().toISOString()
    };
    const adaptedDoc25 = adaptStudyPackageToProcessedDocument(adapterLesson, package25, adapterSession25);
    assert(adaptedDoc25.flashcards.length === 5, "Adaptador UI: 5 flashcards en adaptedDoc con sesión de 25.");
    assert(adaptedDoc25.quizQuestions.length === 5, "Adaptador UI: 5 quizzes en adaptedDoc con sesión de 25.");
    assert(adaptedDoc25.matchPairs.length === 5, "Adaptador UI: 5 matches en adaptedDoc con sesión de 25.");
    assert(adaptedDoc25.speedQuestions.length === 5, "Adaptador UI: 5 speed questions en adaptedDoc con sesión de 25.");
    assert(adaptedDoc25.clozeItems.length === 5, "Adaptador UI: 5 cloze items en adaptedDoc con sesión de 25.");
    assert(adaptedDoc25.sessionStats.sessionActivities === 25, "Adaptador UI: sessionActivities es exactamente 25.");

    // Adaptador con sesión de 19 actividades (2 Match y 2 Cloze)
    const adapterSession19: StudySession = {
      id: "session-19-adapter",
      packageId: package19.id,
      sequence: 1,
      activityIds: result19.selectedActivities.map(a => a.id),
      selectedKnowledgeItemIds: result19.selectedKnowledgeItemIds,
      uncoveredKnowledgeItemIds: [],
      createdAt: new Date().toISOString()
    };
    const adaptedDoc19 = adaptStudyPackageToProcessedDocument(adapterLesson, package19, adapterSession19);
    assert(adaptedDoc19.flashcards.length === 5, "Adaptador UI: 5 flashcards en adaptedDoc con sesión de 19.");
    assert(adaptedDoc19.quizQuestions.length === 5, "Adaptador UI: 5 quizzes en adaptedDoc con sesión de 19.");
    assert(adaptedDoc19.matchPairs.length === 2, "Adaptador UI: 2 matches en adaptedDoc con sesión de 19.");
    assert(adaptedDoc19.speedQuestions.length === 5, "Adaptador UI: 5 speed questions en adaptedDoc con sesión de 19.");
    assert(adaptedDoc19.clozeItems.length === 2, "Adaptador UI: 2 cloze items en adaptedDoc con sesión de 19.");
    assert(adaptedDoc19.sessionStats.sessionActivities === 19, "Adaptador UI: sessionActivities es exactamente 19.");

    console.log(`\n${GREEN}=== TODAS LAS PRUEBAS DE STUDY PACKAGE (PRUEBAS 1-8) PASARON CON ÉXITO ===${RESET}`);
    console.log(`\n${GREEN}=== EL SISTEMA ESTÁ COMPLETAMENTE REVISADO Y APROBADO ===${RESET}`);

  } catch (err: any) {
    console.error(`\n${RED}=== ALGUNAS PRUEBAS FALLARON ===${RESET}`);
    console.error(err);
    process.exit(1);
  } finally {
    StudyPackageGenerator.setGlobalMockProvider(null);
  }
}

runTests();
