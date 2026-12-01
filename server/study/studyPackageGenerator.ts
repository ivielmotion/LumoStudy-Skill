import crypto from "crypto";
import { STUDY_PACKAGE_GENERATOR_VERSION } from "../../src/config/studyPackageVersion";
import { Type } from "../knowledge/aiJsonSchema";
import { AIProviderRequestError } from "../knowledge/aiProviderRuntime";
import type { LessonAnalysisCheckpoint } from "../knowledge/lessonAnalysisCheckpoint";
import { generateStudyActivityDraft } from "./studyActivityDraft";
import { compactLearningDesignSchema } from "./compactLearningDesign";
import {
  KnowledgeItem,
  StudyPackage,
  StudyActivity,
  StudyPackageAIResponse,
  StudyActivityAI,
  StudyGuideEntry,
  StudyPackageCoverage,
  CourseKnowledgeItem,
  KnowledgeRelation,
  StudyFlashcardActivity,
  StudyQuizActivity,
  StudyMatchActivity,
  StudySpeedActivity,
  StudyClozeActivity
} from "../../src/types";
import { AIProvider, getAIProvider } from "../knowledge/lessonAnalyzer";
import { getActiveModel, getActiveProvider } from "../knowledge/modelConfig";
import {
  buildLessonSupportTargetMap,
  getMasteryKnowledgeItems
} from "../knowledge/knowledgeRoles";
import {
  validatePlayableArcadeCoverage,
  calculateCoverage,
  getCompatibleKindsForType
} from "./studyPackageValidation";
import { MIN_ARCADE_ROUND_ITEMS } from "./studyActivityPolicy";
import {
  applyLearningDesignToGuideEntry,
  generateStudyLearningDesign,
  studyLearningDesignResponseSchema,
  type StudyLearningDesignAIResponse
} from "./studyLearningDesign";

// Constante para la versión del generador
export const GENERATOR_VERSION = STUDY_PACKAGE_GENERATOR_VERSION;

/**
 * Contrato que se envía al proveedor para que la respuesta de actividades
 * llegue como JSON estructurado. Antes el generador enviaba `null` aquí y
 * dejaba que el modelo decidiera libremente el formato de salida.
 */
export const studyPackageResponseSchema = {
  type: Type.OBJECT,
  properties: {
    flashcards: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          kind: { type: Type.STRING, enum: ["flashcard"] },
          knowledgeAliases: { type: Type.ARRAY, items: { type: Type.STRING } },
          difficulty: { type: Type.STRING, enum: ["easy", "medium", "hard"] },
          front: { type: Type.STRING },
          back: { type: Type.STRING },
          hint: { type: Type.STRING },
          mnemonic: { type: Type.STRING }
        },
        required: ["kind", "knowledgeAliases", "difficulty", "front", "back"]
      }
    },
    quizzes: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          kind: { type: Type.STRING, enum: ["quiz"] },
          knowledgeAliases: { type: Type.ARRAY, items: { type: Type.STRING } },
          difficulty: { type: Type.STRING, enum: ["easy", "medium", "hard"] },
          question: { type: Type.STRING },
          options: { type: Type.ARRAY, items: { type: Type.STRING } },
          correctIndex: { type: Type.INTEGER },
          explanation: { type: Type.STRING },
          topic: { type: Type.STRING }
        },
        required: ["kind", "knowledgeAliases", "difficulty", "question", "options", "correctIndex", "explanation", "topic"]
      }
    },
    matches: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          kind: { type: Type.STRING, enum: ["match"] },
          knowledgeAliases: { type: Type.ARRAY, items: { type: Type.STRING } },
          difficulty: { type: Type.STRING, enum: ["easy", "medium", "hard"] },
          term: { type: Type.STRING },
          definition: { type: Type.STRING }
        },
        required: ["kind", "knowledgeAliases", "difficulty", "term", "definition"]
      }
    },
    speedQuestions: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          kind: { type: Type.STRING, enum: ["speed"] },
          knowledgeAliases: { type: Type.ARRAY, items: { type: Type.STRING } },
          difficulty: { type: Type.STRING, enum: ["easy", "medium", "hard"] },
          statement: { type: Type.STRING },
          isTrue: { type: Type.BOOLEAN },
          explanation: { type: Type.STRING }
        },
        required: ["kind", "knowledgeAliases", "difficulty", "statement", "isTrue", "explanation"]
      }
    },
    clozeItems: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          kind: { type: Type.STRING, enum: ["cloze"] },
          knowledgeAliases: { type: Type.ARRAY, items: { type: Type.STRING } },
          difficulty: { type: Type.STRING, enum: ["easy", "medium", "hard"] },
          sentenceWithBlank: { type: Type.STRING },
          targetWord: { type: Type.STRING },
          distractors: { type: Type.ARRAY, items: { type: Type.STRING } },
          fullSentence: { type: Type.STRING }
        },
        required: ["kind", "knowledgeAliases", "difficulty", "sentenceWithBlank", "targetWord", "distractors", "fullSentence"]
      }
    }
  },
  required: ["flashcards", "quizzes", "matches", "speedQuestions", "clozeItems"]
};

/**
 * Acepta JSON puro, JSON dentro de un bloque markdown o texto accesorio
 * alrededor del objeto. No altera el contenido: si el objeto sigue siendo
 * inválido, deja que el generador lo rechace y reintente.
 */
export function parseStudyPackageAIResponse(rawResponse: string): StudyPackageAIResponse {
  let cleaned = rawResponse.trim();
  cleaned = cleaned.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();

  const firstObject = cleaned.indexOf("{");
  const lastObject = cleaned.lastIndexOf("}");
  if (firstObject >= 0 && lastObject > firstObject) {
    cleaned = cleaned.slice(firstObject, lastObject + 1);
  }

  return JSON.parse(cleaned) as StudyPackageAIResponse;
}

export function validateStudyPackageCoveragePlan(
  response: StudyPackageAIResponse,
  masteryKnowledgeItems: KnowledgeItem[],
  reverseMap: Record<string, string>
): string[] {
  const activities: StudyActivityAI[] = [
    ...(response.flashcards || []),
    ...(response.quizzes || []),
    ...(response.matches || []),
    ...(response.speedQuestions || []),
    ...(response.clozeItems || [])
  ];
  const kindsByAlias = new Map<string, Set<string>>();

  for (const activity of activities) {
    for (const alias of activity.knowledgeAliases || []) {
      const kinds = kindsByAlias.get(alias) || new Set<string>();
      kinds.add(activity.kind);
      kindsByAlias.set(alias, kinds);
    }
  }

  const errors: string[] = [];
  for (const item of masteryKnowledgeItems) {
    const alias = reverseMap[item.id];
    const kinds = kindsByAlias.get(alias) || new Set<string>();
    if (item.importance === "critical" && kinds.size < 2) {
      errors.push(`${alias} (${item.title}) es critical y necesita al menos 2 tipos de práctica; recibió ${kinds.size}.`);
    } else if (kinds.size < 1) {
      errors.push(`${alias} (${item.title}) es ${item.importance} y no recibió ninguna práctica.`);
    }
  }

  for (const kind of ["match", "speed", "cloze"] as const) {
    const compatibleItems = masteryKnowledgeItems.filter(item =>
      getCompatibleKindsForType(item.type).includes(kind)
    );
    if (compatibleItems.length === 0) continue;

    const requiredCount = Math.min(3, compatibleItems.length);
    const generatedCount = activities.filter(activity => activity.kind === kind).length;
    if (generatedCount < requiredCount) {
      errors.push(
        `La modalidad ${kind} necesita al menos ${requiredCount} actividades distintas para una ronda jugable; recibió ${generatedCount}.`
      );
    }
  }

  return errors;
}

export function addDeterministicCoverageRepairs(
  activities: StudyActivity[],
  masteryKnowledgeItems: KnowledgeItem[]
): StudyActivity[] {
  const repaired = [...activities];
  const kindsByKnowledgeId = new Map<string, Set<StudyActivity["kind"]>>();

  for (const activity of repaired) {
    for (const knowledgeItemId of activity.knowledgeItemIds) {
      const kinds = kindsByKnowledgeId.get(knowledgeItemId) || new Set<StudyActivity["kind"]>();
      kinds.add(activity.kind);
      kindsByKnowledgeId.set(knowledgeItemId, kinds);
    }
  }

  const makeId = (itemId: string, kind: "flashcard" | "speed") => {
    const hash = crypto.createHash("sha256").update(`${itemId}|${kind}|coverage-repair`).digest("hex").slice(0, 10);
    return `activity-${kind}-coverage-${hash}`;
  };

  for (const item of masteryKnowledgeItems) {
    const kinds = kindsByKnowledgeId.get(item.id) || new Set<StudyActivity["kind"]>();
    const requiredKinds = item.importance === "critical" ? 2 : 1;

    while (kinds.size < requiredKinds) {
      if (!kinds.has("flashcard")) {
        repaired.push({
          id: makeId(item.id, "flashcard"),
          kind: "flashcard",
          tool: "flashcards",
          knowledgeItemIds: [item.id],
          difficulty: item.importance === "critical" ? "hard" : item.importance === "high" ? "medium" : "easy",
          front: `¿Cómo explicarías "${item.title}" con tus propias palabras?`,
          back: item.explanation,
          hint: `Piensa en la idea principal, no solo en el término.`
        } as StudyFlashcardActivity);
        kinds.add("flashcard");
      } else if (!kinds.has("speed")) {
        repaired.push({
          id: makeId(item.id, "speed"),
          kind: "speed",
          tool: "arcade",
          knowledgeItemIds: [item.id],
          difficulty: "medium",
          statement: item.explanation,
          isTrue: true,
          explanation: item.explanation
        } as StudySpeedActivity);
        kinds.add("speed");
      } else {
        break;
      }
    }

    kindsByKnowledgeId.set(item.id, kinds);
  }

  return repaired;
}

/**
 * Garantiza que las tres modalidades actuales de LumoArcade tengan una ronda
 * mínima jugable cuando la IA no haya generado suficientes actividades.
 * Estas actividades solo reutilizan el título y la explicación ya validados;
 * no crean conocimientos nuevos ni convierten apoyos en objetivos.
 */
export function addDeterministicArcadeModeRepairs(
  activities: StudyActivity[],
  masteryKnowledgeItems: KnowledgeItem[]
): StudyActivity[] {
  const repaired = [...activities];
  const candidates = masteryKnowledgeItems.filter(item => item.title.trim() && item.explanation.trim());
  if (candidates.length === 0) return repaired;

  const difficultyFor = (item: KnowledgeItem): "easy" | "medium" | "hard" =>
    item.importance === "critical" ? "hard" : item.importance === "high" ? "medium" : "easy";
  const makeId = (item: KnowledgeItem, kind: "match" | "speed" | "cloze") => {
    const hash = crypto.createHash("sha256")
      .update(`${item.id}|${kind}|arcade-mode-repair`)
      .digest("hex")
      .slice(0, 10);
    return `activity-${kind}-coverage-${hash}`;
  };

  const ensureMode = (kind: "match" | "speed" | "cloze") => {
    const targetCount = Math.min(MIN_ARCADE_ROUND_ITEMS, candidates.length);
    const existingCount = repaired.filter(activity => activity.kind === kind).length;
    if (existingCount >= targetCount) return;

    const availableCandidates = candidates.filter(candidate =>
      !repaired.some(activity =>
        activity.kind === kind && activity.knowledgeItemIds.includes(candidate.id)
      )
    );

    for (const item of availableCandidates) {
      if (repaired.filter(activity => activity.kind === kind).length >= targetCount) break;

      if (kind === "match") {
        repaired.push({
          id: makeId(item, kind),
          kind,
          tool: "arcade",
          knowledgeItemIds: [item.id],
          difficulty: difficultyFor(item),
          term: item.title,
          definition: item.explanation
        } as StudyMatchActivity);
        continue;
      }

      if (kind === "speed") {
        const statement = `La idea central de «${item.title}» es: ${item.explanation}`;
        repaired.push({
          id: makeId(item, kind),
          kind,
          tool: "arcade",
          knowledgeItemIds: [item.id],
          difficulty: difficultyFor(item),
          statement,
          isTrue: true,
          explanation: item.explanation
        } as StudySpeedActivity);
        continue;
      }

      const otherTitles = candidates
        .filter(candidate => candidate.id !== item.id)
        .map(candidate => candidate.title)
        .slice(0, 3);
      const sentenceWithBlank = `En esta lección, «[BLANK]» se entiende así: ${item.explanation}`;
      repaired.push({
        id: makeId(item, kind),
        kind,
        tool: "arcade",
        knowledgeItemIds: [item.id],
        difficulty: difficultyFor(item),
        sentenceWithBlank,
        targetWord: item.title,
        distractors: otherTitles.length > 0 ? otherTitles : ["Otra idea de la lección"],
        fullSentence: sentenceWithBlank.replace("[BLANK]", item.title)
      } as StudyClozeActivity);
    }
  };

  ensureMode("match");
  ensureMode("speed");
  ensureMode("cloze");
  return repaired;
}

/**
 * Calcula el fingerprint canónico y estable para una lección, sus conocimientos,
 * contexto de CourseKnowledge y relaciones.
 */
export function calculateLessonFingerprint(
  lessonKnowledge: KnowledgeItem[],
  courseKnowledgeItems: CourseKnowledgeItem[],
  relations: KnowledgeRelation[],
  generatorVersion: string
): string {
  // 1. Ordenar LessonKnowledge por ID
  const sortedLesson = [...lessonKnowledge].sort((a, b) => a.id.localeCompare(b.id));

  // 2. Ordenar CourseKnowledgeItems por ID
  const sortedCourse = [...courseKnowledgeItems].sort((a, b) => a.id.localeCompare(b.id));

  // 3. Ordenar relaciones por ID (si no tienen, usar origen/destino para comparar de forma estable)
  const sortedRelations = [...relations].sort((a, b) => a.id.localeCompare(b.id));

  const canonicalObject = {
    generatorVersion,
    lessonKnowledge: sortedLesson.map(k => ({
      id: k.id,
      type: k.type,
      title: k.title,
      explanation: k.explanation,
      importance: k.importance,
      scope: k.scope || null,
      sourceRefs: k.sourceRefs ? [...k.sourceRefs].sort() : [],
      exampleOfKnowledgeItemIds: k.exampleOfKnowledgeItemIds ? [...k.exampleOfKnowledgeItemIds].sort() : []
    })),
    contextKnowledge: sortedCourse.map(ck => ({
      id: ck.id,
      type: ck.type,
      title: ck.title,
      explanation: ck.explanation,
      importance: ck.importance,
      scope: ck.scope,
      evidence: ck.evidence
        ? [...ck.evidence]
            .sort((a, b) => a.lessonId.localeCompare(b.lessonId) || a.lessonKnowledgeItemId.localeCompare(b.lessonKnowledgeItemId))
            .map(ev => ({
              lessonId: ev.lessonId,
              lessonKnowledgeItemId: ev.lessonKnowledgeItemId,
              sourceRefs: [...ev.sourceRefs].sort()
            }))
        : []
    })),
    relations: sortedRelations.map(r => ({
      id: r.id,
      sourceItemId: r.sourceItemId,
      targetItemId: r.targetItemId,
      relationType: r.relationType,
      description: r.description
    }))
  };

  const serialized = JSON.stringify(canonicalObject);
  return crypto.createHash("sha256").update(serialized).digest("hex");
}


/**
 * Proveedor de IA Mock/Falso para pruebas deterministas
 */
export class MockAIProvider implements AIProvider {
  private responseMock: StudyPackageAIResponse;
  private learningDesignResponseMock?: StudyLearningDesignAIResponse;
  private shouldFail: boolean = false;
  private failCount: number = 0;
  public lastSchema: any = null;

  constructor(mockData: StudyPackageAIResponse, learningDesignMock?: StudyLearningDesignAIResponse) {
    this.responseMock = mockData;
    this.learningDesignResponseMock = learningDesignMock;
  }

  setShouldFail(shouldFail: boolean, count: number = 1) {
    this.shouldFail = shouldFail;
    this.failCount = count;
  }

  async analyze(
    textContent: string,
    systemInstruction: string,
    schema: any,
    signal?: AbortSignal
  ): Promise<string> {
    this.lastSchema = schema;
    if (schema?.properties?.demotions) return JSON.stringify({ demotions: [] });
    if (schema === studyLearningDesignResponseSchema || schema === compactLearningDesignSchema) {
      const aliases = Array.from(textContent.matchAll(/Alias:\s*(K\d+)\s*\nTipo:\s*([^\n]+)/g))
        .map(match => ({ alias: match[1], type: match[2].trim() }));
      const supportAliases = aliases
        .filter(item => item.type === "example" || item.type === "case_study")
        .map(item => item.alias);
      const essentialAliases = aliases
        .filter(item => item.type !== "example" && item.type !== "case_study")
        .map(item => item.alias);
      const design: StudyLearningDesignAIResponse = this.learningDesignResponseMock ?? {
        essentialAliases,
        componentAliases: [],
        supportAliases,
        targetMappings: supportAliases.map(alias => ({ alias, targetAliases: [] })),
        groups: [{
          title: "Conocimientos de la lección",
          summary: "Organización determinista para pruebas heredadas.",
          essentialAliases,
          componentAliases: [],
          supportAliases
        }]
      };
      if (schema === studyLearningDesignResponseSchema) return JSON.stringify(design);
      const targets = new Map(design.targetMappings.map(mapping => [mapping.alias, mapping.targetAliases]));
      return JSON.stringify({
        groups: design.groups.map(({ title, summary }) => ({ title, summary })),
        items: design.groups.flatMap((group, index) => (["essential", "component", "support"] as const)
          .flatMap(role => group[`${role}Aliases`].map(id => ({ id, role, group: index, targets: targets.get(id) ?? [] }))))
      });
    }
    if (this.shouldFail && this.failCount > 0) {
      this.failCount--;
      if (this.failCount === 0) {
        this.shouldFail = false;
      }
      return "CONCURRENCY_OR_MALFORMED_JSON_ERROR";
    }
    return JSON.stringify(this.responseMock);
  }
}

/**
 * Clase encargada de coordinar la generación de un StudyPackage
 */
export class StudyPackageGenerator {
  private provider: AIProvider;
  private model: string;

  private static globalMockProvider: AIProvider | null = null;

  static setGlobalMockProvider(prov: AIProvider | null) {
    this.globalMockProvider = prov;
  }

  constructor(provider?: AIProvider, model?: string) {
    this.provider = provider || StudyPackageGenerator.globalMockProvider || getAIProvider();
    this.model = model || getActiveModel();
  }

  /**
   * Genera el StudyPackage para una lección
   */
  async generate(
    courseId: string,
    lessonId: string,
    knowledgeItems: KnowledgeItem[],
    contextKnowledgeItems: CourseKnowledgeItem[],
    contextRelations: KnowledgeRelation[],
    fingerprint: string,
    signal?: AbortSignal,
    checkpoint?: LessonAnalysisCheckpoint
  ): Promise<StudyPackage> {
    const generatedAt = new Date().toISOString();
    const legacyMasteryKnowledgeItems = getMasteryKnowledgeItems(knowledgeItems);
    const supportTargetMap = buildLessonSupportTargetMap(
      lessonId,
      knowledgeItems,
      contextKnowledgeItems,
      contextRelations
    );
    
    // Crear el StudyPackage base con estado inicial
    const basePackage: Omit<StudyPackage, "guideEntries" | "activities" | "coverage"> = {
      id: `package-${Date.now()}-${crypto.randomUUID().slice(0, 8)}`,
      courseId,
      lessonId,
      generatorVersion: GENERATOR_VERSION,
      provider: getActiveProvider(),
      model: this.model,
      sourceKnowledgeFingerprint: fingerprint,
      status: "error", // por defecto empezamos en error y si pasa validación será ready
      generatedAt,
      updatedAt: generatedAt
    };

    // 1. Validar que cada KnowledgeItem tenga scope no nulo y sourceRefs válidos (no vacíos)
    const validationErrors: string[] = [];
    const guideEntries: StudyGuideEntry[] = [];

    for (const item of knowledgeItems) {
      if (!item.scope) {
        validationErrors.push(`KnowledgeItem ${item.id} tiene un scope nulo o inválido.`);
      }
      if (!item.sourceRefs || !Array.isArray(item.sourceRefs) || item.sourceRefs.length === 0) {
        validationErrors.push(`KnowledgeItem ${item.id} no posee referencias a fragmentos de origen (sourceRefs).`);
      }

      if (item.scope) {
        const isSupport = item.type === "example" || item.type === "case_study";
        guideEntries.push({
          knowledgeItemId: item.id,
          title: item.title,
          explanation: item.explanation,
          type: item.type,
          importance: item.importance,
          scope: item.scope,
          sourceRefs: item.sourceRefs || [],
          isSupport,
          supportTargetKnowledgeItemIds: isSupport ? (supportTargetMap.get(item.id) || []) : undefined
        });
      }
    }

    if (validationErrors.length > 0) {
      return {
        ...basePackage,
        status: "error",
        guideEntries,
        activities: [],
        coverage: this.emptyCoverage(legacyMasteryKnowledgeItems.map(k => k.id)),
        errorMessage: `Error de compatibilidad heredada: ${validationErrors.join(" | ")}`
      };
    }

    // 2. Organizar el inventario completo antes de convertirlo en obligaciones
    // de estudio. La extracción sigue siendo exhaustiva, pero solo los essential
    // generan dominio, actividades y SRS independientes.
    const designLesson = async () => {
      const result = await generateStudyLearningDesign(this.provider, knowledgeItems, supportTargetMap, signal, checkpoint);
      if (!result.design) throw new Error(result.errors.join(" | "));
      return result.design;
    };
    let learningDesign;
    try {
      learningDesign = checkpoint
        ? await checkpoint.run("activities:design", [getActiveModel(), fingerprint], designLesson)
        : await designLesson();
    } catch (error) {
      signal?.throwIfAborted();
      if (error instanceof AIProviderRequestError) throw error;
      return {
        ...basePackage,
        status: "error",
        guideEntries,
        activities: [],
        coverage: this.emptyCoverage(legacyMasteryKnowledgeItems.map(k => k.id)),
        errorMessage: `No se pudo organizar pedagógicamente la lección: ${error instanceof Error ? error.message : "Respuesta inválida de la IA."}`
      };
    }

    const designedGuideEntries = guideEntries.map(entry =>
      applyLearningDesignToGuideEntry(entry, learningDesign)
    );
    const essentialIdSet = new Set(learningDesign.essentialKnowledgeItemIds);
    const componentIdSet = new Set(learningDesign.componentKnowledgeItemIds);
    const supportIdSet = new Set(learningDesign.supportKnowledgeItemIds);
    const masteryKnowledgeItems = knowledgeItems.filter(item => essentialIdSet.has(item.id));
    const componentKnowledgeItems = knowledgeItems.filter(item => componentIdSet.has(item.id));
    const designedSupportKnowledgeItems = knowledgeItems.filter(item => supportIdSet.has(item.id));

    // 3. Mapear únicamente los conocimientos esenciales a aliases evaluables.
    const aliasesMap: Record<string, string> = {};
    const reverseMap: Record<string, string> = {};
    masteryKnowledgeItems.forEach((item, index) => {
      const alias = `K${String(index + 1).padStart(3, "0")}`; // K001, K002...
      aliasesMap[alias] = item.id;
      reverseMap[item.id] = alias;
    });

    // 4. Crear el prompt y la instrucción del sistema
    const systemInstruction = `Eres un experto en diseño de actividades de estudio para LumoStudy.
Tu tarea es generar un banco completo y proporcional a todos los conocimientos esenciales provistos. El banco puede crecer cuando la lección tenga más objetivos independientes; no uses una cantidad fija ni limites la respuesta a 25 actividades. La pantalla mostrará sesiones pequeñas y rotativas, pero el banco debe conservar la cobertura completa.
Debes devolver un único objeto JSON que cumpla estrictamente con el siguiente esquema:
{
  "flashcards": [{"kind": "flashcard", "knowledgeAliases": ["K001"], "difficulty": "easy"|"medium"|"hard", "front": "pregunta", "back": "respuesta", "hint": "pista opcional", "mnemonic": "regla opcional"}],
  "quizzes": [{"kind": "quiz", "knowledgeAliases": ["K002", "K003"], "difficulty": "easy"|"medium"|"hard", "question": "pregunta", "options": ["opcion1", "opcion2", "opcion3", "opcion4"], "correctIndex": 0-3, "explanation": "explicación", "topic": "tema"}],
  "matches": [{"kind": "match", "knowledgeAliases": ["K004"], "difficulty": "easy"|"medium"|"hard", "term": "término", "definition": "definición"}],
  "speedQuestions": [{"kind": "speed", "knowledgeAliases": ["K005"], "difficulty": "easy"|"medium"|"hard", "statement": "afirmación", "isTrue": true|false, "explanation": "explicación"}],
  "clozeItems": [{"kind": "cloze", "knowledgeAliases": ["K006"], "difficulty": "easy"|"medium"|"hard", "sentenceWithBlank": "texto con [BLANK]", "targetWord": "palabra", "distractors": ["d1", "d2"], "fullSentence": "texto completo"}]
}

Reglas obligatorias:
1. Utiliza únicamente los aliases provistos (K001, K002...) en 'knowledgeAliases'.
2. Los componentes, ejemplos y casos aparecen como material de apoyo, sin alias evaluable propio. Puedes usarlos para crear preguntas ricas, pero cada actividad debe apuntar únicamente a los conocimientos esenciales que ayudan a comprender.
3. Cobertura proporcional: crea al menos una práctica compatible para cada conocimiento essential, incluso si su importancia es low. Para cada critical crea prácticas en dos herramientas compatibles distintas. No agrupes aliases solo para reducir la cantidad: relaciónalos únicamente cuando la actividad evalúe realmente todos esos conocimientos.
   - Para cada modalidad Arcade compatible con al menos tres conocimientos esenciales, crea como mínimo tres actividades distintas y, cuando el contenido lo permita, una actividad por conocimiento esencial. El selector usará una ronda variable de tres a seis actividades; el banco debe ser más amplio que una sola ronda.
4. Aplica las siguientes restricciones pedagógicas según el tipo de conocimiento:
   - concept/subconcept/definition/technical_term/principle/rule/method/process: compatibles con flashcard, quiz, match, speed y cloze. Usa Match cuando se pueda relacionar claramente el título con su explicación y Cloze cuando se pueda completar una palabra o concepto sin ambigüedad.
   - Los componentes y apoyos no tienen alias propio: nunca crees una actividad cuyo resultado los convierta en SRS independiente.
5. No dejes ningún conocimiento essential sin cobertura. No inventes aliases ni información no respaldada por la lección.
6. Redacta todo en español claro y natural para una persona que aprende por primera vez. Usa palabras cotidianas, frases cortas y una sola idea principal por pregunta o respuesta. Conserva un término técnico solo cuando sea necesario y explícalo de inmediato con palabras sencillas.
7. Evita preguntas mecánicas repetidas como “¿Qué debes recordar sobre X?”. Formula preguntas naturales y variadas que comprueben comprensión, diferencia, causa, uso o ejemplo.
   - No copies literalmente la explicación como afirmación de Velocidad. No uses frases prefabricadas como “En esta lección, [BLANK] se entiende así”. Cada actividad debe obligar a recordar, distinguir o aplicar una idea respaldada por el material.
8. Antes de responder, realiza un inventario interno de todos los aliases essential y comprueba que cada uno aparezca en al menos una práctica compatible. Si la lección tiene muchos conocimientos, amplía el banco en lugar de sacrificar cobertura.`;

    const formatKnowledge = (items: KnowledgeItem[]) => items.map(item => {
      const alias = reverseMap[item.id];
      return `Alias: ${alias}
ID Real: ${item.id}
Tipo: ${item.type}
Título: ${item.title}
Explicación: ${item.explanation}
Importancia: ${item.importance}
Scope: ${item.scope}
Referencias (sourceRefs): ${JSON.stringify(item.sourceRefs)}
---`;
    }).join("\n");

    const formattedContext = contextKnowledgeItems.map(item => {
      return `- [Contexto Relacionado] ${item.title}: ${item.explanation} (Tipo: ${item.type})`;
    }).join("\n");

    const formatDependentKnowledge = (item: KnowledgeItem, label: string) => {
      const targetIds = learningDesign.masteryTargetsByKnowledgeItemId[item.id] || [];
      const targetNames = masteryKnowledgeItems
        .filter(target => targetIds.includes(target.id))
        .map(target => target.title);
      return `- [${label}${targetNames.length > 0 ? ` de: ${targetNames.join(", ")}` : " sin objetivo identificado"}] ${item.title}: ${item.explanation}`;
    };
    const formattedComponents = componentKnowledgeItems
      .map(item => formatDependentKnowledge(item, "Componente"))
      .join("\n");
    const formattedSupport = designedSupportKnowledgeItems
      .map(item => formatDependentKnowledge(item, "Apoyo"))
      .join("\n");

    const buildPrompt = (items: KnowledgeItem[]) => `Genera las actividades para los siguientes conocimientos de la lección:

${formatKnowledge(items)}

${formattedComponents ? `Componentes y detalles de los conocimientos esenciales (úsalos como contexto; no crear SRS independiente):\n${formattedComponents}\n` : ""}

${formattedSupport ? `Ejemplos y material de apoyo de la lección (no crear tarjetas independientes para estos elementos):\n${formattedSupport}\n` : ""}

${contextKnowledgeItems.length > 0 ? `Contexto global del curso relacionado:\n${formattedContext}\n` : ""}
Devuelve exclusivamente el JSON válido sin markdown ni explicaciones adicionales.`;

    let aiParsed: StudyPackageAIResponse;
    try {
      aiParsed = await generateStudyActivityDraft({
        items: masteryKnowledgeItems, aliases: aliasesMap, provider: this.provider,
        instructions: systemInstruction, schema: studyPackageResponseSchema, prompt: buildPrompt,
        parse: parseStudyPackageAIResponse,
        coverageErrors: (draft, items) => validateStudyPackageCoveragePlan(draft, items, reverseMap),
        checkpoint, signal
      });
    } catch (error) {
      signal?.throwIfAborted();
      if (error instanceof AIProviderRequestError) throw error;
      const detail = error instanceof Error ? error.message : "Respuesta inválida de la IA.";
      return {
        ...basePackage,
        status: "error",
        guideEntries: designedGuideEntries,
        activities: [],
        coverage: this.emptyCoverage(masteryKnowledgeItems.map(k => k.id)),
        errorMessage: `Error de validación de IA tras reintentos: ${detail}`
      };
    }

    // 6. Traducir aliases de IA a IDs reales y generar IDs de actividades
    const activities: StudyActivity[] = [];

    const mapBase = (act: StudyActivityAI) => {
      const realIds = act.knowledgeAliases.map(alias => aliasesMap[alias]).filter(Boolean);
      let tool: StudyActivity["tool"] = "arcade";
      if (act.kind === "flashcard") tool = "flashcards";
      if (act.kind === "quiz") tool = "quiz";

      return {
        id: `activity-${act.kind}-${crypto.randomUUID().slice(0, 8)}`,
        kind: act.kind,
        tool,
        knowledgeItemIds: realIds,
        difficulty: act.difficulty
      };
    };

    if (aiParsed.flashcards) {
      aiParsed.flashcards.forEach(fc => {
        activities.push({
          ...mapBase(fc),
          kind: "flashcard",
          front: fc.front,
          back: fc.back,
          hint: typeof fc.hint === "string" ? fc.hint.trim() || undefined : undefined,
          mnemonic: typeof fc.mnemonic === "string" ? fc.mnemonic.trim() || undefined : undefined
        } as StudyFlashcardActivity);
      });
    }

    if (aiParsed.quizzes) {
      aiParsed.quizzes.forEach(q => {
        activities.push({
          ...mapBase(q),
          kind: "quiz",
          question: q.question,
          options: q.options,
          correctIndex: q.correctIndex,
          explanation: q.explanation,
          topic: q.topic
        } as StudyQuizActivity);
      });
    }

    if (aiParsed.matches) {
      aiParsed.matches.forEach(m => {
        activities.push({
          ...mapBase(m),
          kind: "match",
          term: m.term,
          definition: m.definition
        } as StudyMatchActivity);
      });
    }

    if (aiParsed.speedQuestions) {
      aiParsed.speedQuestions.forEach(s => {
        activities.push({
          ...mapBase(s),
          kind: "speed",
          statement: s.statement,
          isTrue: s.isTrue,
          explanation: s.explanation
        } as StudySpeedActivity);
      });
    }

    if (aiParsed.clozeItems) {
      aiParsed.clozeItems.forEach(c => {
        activities.push({
          ...mapBase(c),
          kind: "cloze",
          sentenceWithBlank: c.sentenceWithBlank,
          targetWord: c.targetWord,
          distractors: c.distractors,
          fullSentence: c.fullSentence
        } as StudyClozeActivity);
      });
    }

    // 7. Garantizar y calcular cobertura. La IA puede dejar conocimientos
    // esenciales fuera. Completar esos
    // huecos con prácticas derivadas únicamente del KnowledgeItem validado.
    const activitiesWithCoverage = addDeterministicCoverageRepairs(activities, masteryKnowledgeItems);
    const activitiesWithArcadeModes = addDeterministicArcadeModeRepairs(
      activitiesWithCoverage,
      masteryKnowledgeItems
    );
    const coverage = calculateCoverage(activitiesWithArcadeModes, masteryKnowledgeItems);
    const playableArcadeErrors = validatePlayableArcadeCoverage(
      activitiesWithArcadeModes,
      masteryKnowledgeItems
    );

    // 8. Evaluar si cumple con listado de uncovered de alta importancia
    if (coverage.importantUncoveredKnowledgeItemIds.length > 0) {
      const missingIds = coverage.importantUncoveredKnowledgeItemIds.join(", ");
      return {
        ...basePackage,
        status: "error",
        guideEntries: designedGuideEntries,
        activities: activitiesWithArcadeModes,
        coverage,
        errorMessage: `El paquete pedagógico carece de cobertura práctica para conocimientos importantes obligatorios: [${missingIds}].`
      };
    }

    if (playableArcadeErrors.length > 0) {
      return {
        ...basePackage,
        status: "error",
        guideEntries: designedGuideEntries,
        activities: activitiesWithArcadeModes,
        coverage,
        errorMessage: `El banco no tiene rondas Arcade jugables: ${playableArcadeErrors.join(" | ")}`
      };
    }

    // Paquete listo y completo
    return {
      ...basePackage,
      status: "ready",
      guideEntries: designedGuideEntries,
      activities: activitiesWithArcadeModes,
      coverage
    };
  }

  private emptyCoverage(knowledgeItemIds: string[]): StudyPackageCoverage {
    return {
      totalKnowledgeItemIds: knowledgeItemIds,
      guideCoveredKnowledgeItemIds: [...knowledgeItemIds],
      practiceCoveredKnowledgeItemIds: [],
      practiceUncoveredKnowledgeItemIds: [...knowledgeItemIds],
      importantUncoveredKnowledgeItemIds: [],
      byKnowledgeItem: {},
      byTool: {
        flashcards: [],
        quiz: [],
        arcadeMatch: [],
        arcadeSpeed: [],
        arcadeCloze: []
      }
    };
  }
}
