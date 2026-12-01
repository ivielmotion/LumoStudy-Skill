import crypto from "crypto";
import {
  CourseUnit,
  Lesson,
  CourseKnowledge,
  CourseKnowledgeItem,
  KnowledgeRelation,
  ReviewPackage,
  ReviewPackageAIResponse,
  ReviewActivityAI,
  ReviewActivity,
  ReviewScope
} from "../../src/types";
import {
  getCourseKnowledgeItemsForUnit,
  getKnowledgeRelationsForUnit
} from "./unitMasteryDomain";
import {
  validateReviewPackageAIResponse,
  calculateReviewCoverage
} from "./reviewPackageValidation";
import { getAIProvider } from "../knowledge/lessonAnalyzer";
import { getActiveModel, getActiveProvider } from "../knowledge/modelConfig";

import { StudyPackage } from "../../src/types";
import { filterCourseKnowledgeToEssential } from "../study/learningDesignScope";

export const REVIEW_GENERATOR_VERSION = "3.0.0-unit-essential-learning-design";

export type ReviewAIProvider = (
  prompt: string,
  systemInstruction: string
) => Promise<ReviewPackageAIResponse>;

let globalMockReviewProvider: ReviewAIProvider | null = null;

/**
 * Normaliza el texto de preguntas/enunciados para comparación determinista de duplicados.
 */
export function normalizeActivityText(text: string): string {
  if (!text) return "";
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "") // remover tildes y diacríticos
    .replace(/[^\w\s]/gi, "") // remover signos de puntuación
    .replace(/\s+/g, " ") // colapsar espacios
    .trim();
}

/**
 * Extrae las firmas de texto normalizadas de los paquetes de las lecciones.
 */
export function extractLessonActivitySignatures(lessonPackages?: StudyPackage[]): Set<string> {
  const set = new Set<string>();
  if (!lessonPackages) return set;
  for (const pkg of lessonPackages) {
    for (const act of pkg.activities || []) {
      if (act.kind === "flashcard" && (act as any).front) {
        set.add(normalizeActivityText((act as any).front));
      } else if (act.kind === "quiz" && (act as any).question) {
        set.add(normalizeActivityText((act as any).question));
      } else if (act.kind === "match" && (act as any).term) {
        set.add(normalizeActivityText((act as any).term));
      } else if (act.kind === "speed" && (act as any).statement) {
        set.add(normalizeActivityText((act as any).statement));
      } else if (act.kind === "cloze" && (act as any).sentenceWithBlank) {
        set.add(normalizeActivityText((act as any).sentenceWithBlank));
      }
    }
  }
  return set;
}

function normalizeReviewAIResponse(
  response: ReviewPackageAIResponse,
  unitCourseItems: CourseKnowledgeItem[],
  aliasesMap: Record<string, string>,
  relationAliasesMap: Record<string, string>,
  unitRelations: KnowledgeRelation[],
  hasMultiLesson: boolean,
  existingLessonSignatures: Set<string> = new Set()
): ReviewPackageAIResponse {
  const itemById = new Map(unitCourseItems.map(item => [item.id, item]));
  const relById = new Map(unitRelations.map(rel => [rel.id, rel]));
  const seenPackageSignatures = new Set<string>();

  const normalizeActivities = <T extends ReviewActivityAI>(activities: T[] | undefined): T[] => {
    const validUnique: T[] = [];

    for (const activity of activities || []) {
      // 1. Extraer firma de texto para control de duplicados
      let textSignature = "";
      if (activity.kind === "flashcard") textSignature = normalizeActivityText((activity as any).front || "");
      else if (activity.kind === "quiz") textSignature = normalizeActivityText((activity as any).question || "");
      else if (activity.kind === "match") textSignature = normalizeActivityText((activity as any).term || "");
      else if (activity.kind === "speed") textSignature = normalizeActivityText((activity as any).statement || "");
      else if (activity.kind === "cloze") textSignature = normalizeActivityText((activity as any).sentenceWithBlank || "");

      if (!textSignature) continue;

      // 2. Descartar duplicados literales o casi idénticos de lecciones o del mismo paquete de unidad
      if (existingLessonSignatures.has(textSignature) || seenPackageSignatures.has(textSignature)) {
        continue;
      }

      // 3. Compatibilidad pedagógica con la herramienta
      const realItems = (activity.courseKnowledgeAliases || [])
        .map(alias => itemById.get(aliasesMap[alias]))
        .filter(Boolean) as CourseKnowledgeItem[];

      const distinctItemIds = new Set(realItems.map(item => item.id));
      const distinctLessons = new Set<string>();
      for (const item of realItems) {
        for (const evidence of item.evidence || []) {
          distinctLessons.add(evidence.lessonId);
        }
      }

      const isToolCompatible = realItems.every(item => {
        if (["method", "process"].includes(item.type) && ["match", "cloze"].includes(activity.kind)) {
          return false;
        }
        if (["example", "case_study"].includes(item.type) && ["match", "cloze", "speed"].includes(activity.kind)) {
          return false;
        }
        return true;
      });

      if (!isToolCompatible) continue;

      // Validar relaciones declaradas
      const validRelationAliases: string[] = [];
      for (const relAlias of activity.relationAliases || []) {
        const relId = relationAliasesMap[relAlias];
        if (relId) {
          const rel = relById.get(relId);
          if (rel && distinctItemIds.has(rel.sourceItemId) && distinctItemIds.has(rel.targetItemId)) {
            validRelationAliases.push(relAlias);
          }
        }
      }

      let finalEvalLevel = activity.evalLevel;

      // 4. Regla estricta de conexión:
      // - Al menos dos conceptos distintos (distinctItemIds.size >= 2)
      // - En unidades multi-lección, respaldados por al menos dos lecciones diferentes
      if (activity.evalLevel === "connection") {
        const hasMinConcepts = distinctItemIds.size >= 2;
        const hasMultiLessonSpan = !hasMultiLesson || distinctLessons.size >= 2;
        if (!hasMinConcepts || !hasMultiLessonSpan) {
          finalEvalLevel = "recall";
        }
      }

      // 5. Regla estricta de aplicación:
      // - Al menos dos conceptos distintos (no se aprueba aplicación con 1 solo concepto)
      // - En unidades multi-lección, integrar conceptos de distintas lecciones
      if (activity.evalLevel === "application") {
        const hasMinConcepts = distinctItemIds.size >= 2;
        const hasMultiLessonSpan = !hasMultiLesson || distinctLessons.size >= 2;
        if (!hasMinConcepts || !hasMultiLessonSpan) {
          finalEvalLevel = "recall";
        }
      }

      seenPackageSignatures.add(textSignature);
      validUnique.push({
        ...activity,
        evalLevel: finalEvalLevel,
        relationAliases: validRelationAliases.length > 0 ? validRelationAliases : undefined
      });

      if (validUnique.length === 5) {
        break;
      }
    }

    return validUnique;
  };

  return {
    ...response,
    flashcards: normalizeActivities(response.flashcards),
    quizzes: normalizeActivities(response.quizzes),
    matches: normalizeActivities(response.matches),
    speedQuestions: normalizeActivities(response.speedQuestions),
    clozeItems: normalizeActivities(response.clozeItems)
  };
}

const REVIEW_LEVEL_SCHEMA = {
  type: "string",
  enum: ["recall", "connection", "application"]
};

const REVIEW_DIFFICULTY_SCHEMA = {
  type: "string",
  enum: ["easy", "medium", "hard"]
};

const REVIEW_ALIASES_SCHEMA = {
  type: "array",
  items: { type: "string" }
};

const REVIEW_RELATION_ALIASES_SCHEMA = {
  type: "array",
  items: { type: "string" }
};

const REVIEW_PACKAGE_RESPONSE_SCHEMA = {
  type: "object",
  properties: {
    flashcards: {
      type: "array",
      items: {
        type: "object",
        properties: {
          kind: { type: "string", enum: ["flashcard"] },
          evalLevel: REVIEW_LEVEL_SCHEMA,
          courseKnowledgeAliases: REVIEW_ALIASES_SCHEMA,
          relationAliases: REVIEW_RELATION_ALIASES_SCHEMA,
          difficulty: REVIEW_DIFFICULTY_SCHEMA,
          front: { type: "string" },
          back: { type: "string" },
          hint: { type: "string" },
          mnemonic: { type: "string" }
        },
        required: ["kind", "evalLevel", "courseKnowledgeAliases", "difficulty", "front", "back"]
      }
    },
    quizzes: {
      type: "array",
      items: {
        type: "object",
        properties: {
          kind: { type: "string", enum: ["quiz"] },
          evalLevel: REVIEW_LEVEL_SCHEMA,
          courseKnowledgeAliases: REVIEW_ALIASES_SCHEMA,
          relationAliases: REVIEW_RELATION_ALIASES_SCHEMA,
          difficulty: REVIEW_DIFFICULTY_SCHEMA,
          question: { type: "string" },
          options: { type: "array", items: { type: "string" } },
          correctIndex: { type: "integer" },
          explanation: { type: "string" },
          topic: { type: "string" },
          scenario: { type: "string" }
        },
        required: ["kind", "evalLevel", "courseKnowledgeAliases", "difficulty", "question", "options", "correctIndex", "explanation", "topic"]
      }
    },
    matches: {
      type: "array",
      items: {
        type: "object",
        properties: {
          kind: { type: "string", enum: ["match"] },
          evalLevel: REVIEW_LEVEL_SCHEMA,
          courseKnowledgeAliases: REVIEW_ALIASES_SCHEMA,
          relationAliases: REVIEW_RELATION_ALIASES_SCHEMA,
          difficulty: REVIEW_DIFFICULTY_SCHEMA,
          term: { type: "string" },
          definition: { type: "string" }
        },
        required: ["kind", "evalLevel", "courseKnowledgeAliases", "difficulty", "term", "definition"]
      }
    },
    speedQuestions: {
      type: "array",
      items: {
        type: "object",
        properties: {
          kind: { type: "string", enum: ["speed"] },
          evalLevel: REVIEW_LEVEL_SCHEMA,
          courseKnowledgeAliases: REVIEW_ALIASES_SCHEMA,
          relationAliases: REVIEW_RELATION_ALIASES_SCHEMA,
          difficulty: REVIEW_DIFFICULTY_SCHEMA,
          statement: { type: "string" },
          isTrue: { type: "boolean" },
          explanation: { type: "string" }
        },
        required: ["kind", "evalLevel", "courseKnowledgeAliases", "difficulty", "statement", "isTrue", "explanation"]
      }
    },
    clozeItems: {
      type: "array",
      items: {
        type: "object",
        properties: {
          kind: { type: "string", enum: ["cloze"] },
          evalLevel: REVIEW_LEVEL_SCHEMA,
          courseKnowledgeAliases: REVIEW_ALIASES_SCHEMA,
          relationAliases: REVIEW_RELATION_ALIASES_SCHEMA,
          difficulty: REVIEW_DIFFICULTY_SCHEMA,
          sentenceWithBlank: { type: "string" },
          targetWord: { type: "string" },
          distractors: { type: "array", items: { type: "string" } },
          fullSentence: { type: "string" }
        },
        required: ["kind", "evalLevel", "courseKnowledgeAliases", "difficulty", "sentenceWithBlank", "targetWord", "distractors", "fullSentence"]
      }
    }
  },
  required: ["flashcards", "quizzes", "matches", "speedQuestions", "clozeItems"]
};

function parseReviewAIResponse(rawResponse: string): ReviewPackageAIResponse {
  const normalized = rawResponse
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "");

  const parsed = JSON.parse(normalized);
  if (!parsed || typeof parsed !== "object") {
    throw new Error("La IA devolvió una respuesta que no es un objeto JSON.");
  }

  return parsed as ReviewPackageAIResponse;
}

function createDefaultReviewProvider(): ReviewAIProvider {
  return async (prompt, systemInstruction) => {
    const provider = getAIProvider();
    const rawResponse = await provider.analyze(
      prompt,
      systemInstruction,
      REVIEW_PACKAGE_RESPONSE_SCHEMA
    );
    return parseReviewAIResponse(rawResponse);
  };
}

function canonicalStringify(obj: any): string {
  if (obj === null || typeof obj !== "object") {
    return JSON.stringify(obj);
  }
  if (Array.isArray(obj)) {
    return "[" + obj.map(canonicalStringify).join(",") + "]";
  }
  const keys = Object.keys(obj).sort();
  return "{" + keys.map(k => JSON.stringify(k) + ":" + canonicalStringify(obj[k])).join(",") + "}";
}

export class ReviewPackageGenerator {
  static setGlobalMockProvider(provider: ReviewAIProvider | null) {
    globalMockReviewProvider = provider;
  }

  /**
   * Calcula el fingerprint canónico para la unidad.
   * Cambia si cambian las lecciones, conceptos del curso, evidencias o relaciones.
   */
  static calculateFingerprint(
    unitId: string,
    unitLessons: Lesson[],
    unitCourseItems: CourseKnowledgeItem[],
    unitRelations: KnowledgeRelation[]
  ): string {
    const sortedLessons = [...unitLessons].sort((a, b) => a.id.localeCompare(b.id)).map(l => ({
      id: l.id,
      title: l.title,
      summary: l.summary,
      order: l.order
    }));

    const sortedItems = [...unitCourseItems].sort((a, b) => a.id.localeCompare(b.id)).map(item => ({
      id: item.id,
      type: item.type,
      title: item.title,
      explanation: item.explanation,
      importance: item.importance,
      scope: item.scope,
      evidence: (item.evidence || []).map(ev => ({
        lessonId: ev.lessonId,
        lessonKnowledgeItemId: ev.lessonKnowledgeItemId,
        sourceRefs: [...(ev.sourceRefs || [])].sort()
      })).sort((a, b) => `${a.lessonId}_${a.lessonKnowledgeItemId}`.localeCompare(`${b.lessonId}_${b.lessonKnowledgeItemId}`))
    }));

    const sortedRelations = [...unitRelations].sort((a, b) => a.id.localeCompare(b.id)).map(r => ({
      id: r.id,
      sourceItemId: r.sourceItemId,
      targetItemId: r.targetItemId,
      relationType: r.relationType,
      description: r.description
    }));

    const payload = {
      generatorVersion: REVIEW_GENERATOR_VERSION,
      unitId,
      lessons: sortedLessons,
      items: sortedItems,
      relations: sortedRelations
    };

    const canonicalJson = canonicalStringify(payload);
    return crypto.createHash("sha256").update(canonicalJson).digest("hex");
  }

  /**
   * Genera el paquete de repaso para una unidad.
   */
  static async generateUnitReviewPackage(
    courseId: string,
    unit: CourseUnit,
    unitLessons: Lesson[],
    courseKnowledge: CourseKnowledge | undefined,
    allRelations: KnowledgeRelation[],
    lessonStudyPackagesOrProvider?: StudyPackage[] | ReviewAIProvider,
    providerOverride?: ReviewAIProvider
  ): Promise<ReviewPackage> {
    let lessonStudyPackages: StudyPackage[] = [];
    let activeProviderOverride = providerOverride;

    if (typeof lessonStudyPackagesOrProvider === "function") {
      activeProviderOverride = lessonStudyPackagesOrProvider as ReviewAIProvider;
      lessonStudyPackages = [];
    } else if (Array.isArray(lessonStudyPackagesOrProvider)) {
      lessonStudyPackages = lessonStudyPackagesOrProvider;
    }
    const lessonIds = new Set(unitLessons.map(lesson => lesson.id));
    const essentialCourseKnowledge = courseKnowledge
      ? filterCourseKnowledgeToEssential(courseKnowledge, lessonStudyPackages, lessonIds)
      : undefined;
    const unitCourseItems = getCourseKnowledgeItemsForUnit(unitLessons, essentialCourseKnowledge);
    const unitContextItems = getCourseKnowledgeItemsForUnit(unitLessons, courseKnowledge, { includeSupport: true });
    const unitRelations = getKnowledgeRelationsForUnit(unitContextItems, allRelations);

    const fingerprint = ReviewPackageGenerator.calculateFingerprint(
      unit.id,
      unitLessons,
      unitCourseItems,
      unitRelations
    );

    const basePackage: ReviewPackage = {
      id: `rev-pkg-${unit.id}-${Date.now()}`,
      courseId,
      scope: "unit",
      unitId: unit.id,
      generatorVersion: REVIEW_GENERATOR_VERSION,
      provider: getActiveProvider(),
      model: getActiveModel(),
      sourceKnowledgeFingerprint: fingerprint,
      status: "error",
      generatedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      includedLessonIds: unitLessons.map(l => l.id),
      activities: [],
      coverage: {
        totalCourseKnowledgeItemIds: unitCourseItems.map(k => k.id),
        criticalCourseKnowledgeItemIds: unitCourseItems.filter(k => k.importance === "critical").map(k => k.id),
        highCourseKnowledgeItemIds: unitCourseItems.filter(k => k.importance === "high").map(k => k.id),
        coveredCourseKnowledgeItemIds: [],
        uncoveredCourseKnowledgeItemIds: unitCourseItems.map(k => k.id),
        byEvalLevel: { recall: [], connection: [], application: [] },
        byLesson: {}
      }
    };

    if (unitLessons.length === 0 || unitCourseItems.length === 0) {
      basePackage.errorMessage = "La unidad no contiene lecciones o conocimientos para generar un paquete de repaso.";
      return basePackage;
    }

    // Mapeo determinista de Aliases
    const aliasesMap: Record<string, string> = {}; // K001 -> realId
    const reverseAliasesMap: Record<string, string> = {}; // realId -> K001
    unitCourseItems.forEach((item, idx) => {
      const alias = `K${String(idx + 1).padStart(3, "0")}`;
      aliasesMap[alias] = item.id;
      reverseAliasesMap[item.id] = alias;
    });

    const relAliasesMap: Record<string, string> = {};
    const reverseRelAliasesMap: Record<string, string> = {};
    unitRelations.forEach((rel, idx) => {
      const alias = `R${String(idx + 1).padStart(3, "0")}`;
      relAliasesMap[alias] = rel.id;
      reverseRelAliasesMap[rel.id] = alias;
    });

    const hasMultiLesson = unitLessons.length >= 2;
    const existingLessonSignatures = extractLessonActivitySignatures(lessonStudyPackages);

    const systemInstruction = `Eres un experto pedagógico de LumoStudy especializado en evaluación y repaso integrador de unidades de aprendizaje.
Tu tarea es generar un banco de actividades de repaso para la unidad "${unit.title}", cubriendo 3 niveles pedagógicos:
1. Recuerdo (recall): consolidación de conceptos concretos de las lecciones. No copies literalmente preguntas de las lecciones.
2. Conexión (connection): preguntas que articulan y relacionan conceptos provenientes de diferentes lecciones mediante relaciones reales.
3. Aplicación (application): escenarios, casos breves o dilemas prácticos que requieren utilizar varios conceptos de la unidad.

Debes devolver un objeto JSON con la siguiente estructura:
{
  "flashcards": [{"kind": "flashcard", "evalLevel": "recall"|"connection"|"application", "courseKnowledgeAliases": ["K001"], "difficulty": "easy"|"medium"|"hard", "front": "...", "back": "...", "hint": "...", "mnemonic": "..."}],
  "quizzes": [{"kind": "quiz", "evalLevel": "recall"|"connection"|"application", "courseKnowledgeAliases": ["K001", "K002"], "relationAliases": ["R001"], "difficulty": "easy"|"medium"|"hard", "question": "...", "options": ["o1", "o2", "o3", "o4"], "correctIndex": 0, "explanation": "...", "topic": "...", "scenario": "..."}],
  "matches": [{"kind": "match", "evalLevel": "recall"|"connection", "courseKnowledgeAliases": ["K001"], "difficulty": "easy"|"medium"|"hard", "term": "...", "definition": "..."}],
  "speedQuestions": [{"kind": "speed", "evalLevel": "recall"|"connection", "courseKnowledgeAliases": ["K001"], "difficulty": "easy"|"medium"|"hard", "statement": "...", "isTrue": true, "explanation": "..."}],
  "clozeItems": [{"kind": "cloze", "evalLevel": "recall"|"connection", "courseKnowledgeAliases": ["K001"], "difficulty": "easy"|"medium"|"hard", "sentenceWithBlank": "... [BLANK] ...", "targetWord": "...", "distractors": ["d1", "d2"], "fullSentence": "..."}]
}

Reglas obligatorias:
1. Utiliza únicamente los aliases provistos (K001, K002...) y (R001, R002...).
2. Objetivo de cantidad: genera entre 5 y 7 actividades candidatas por tipo para asegurar un banco robusto sin duplicados.
3. NO COPIES preguntas de las lecciones individuales. Formula preguntas integradoras nuevas.
4. Si la unidad tiene dos o más lecciones, incluye actividades de conexión que vinculen conceptos de diferentes lecciones. Cada actividad marcada como connection debe usar aliases de conceptos respaldados por al menos dos lecciones distintas. Si no puedes cumplirlo, márcala como recall.
5. Incluye actividades de aplicación que integren múltiples conceptos en situaciones o preguntas de análisis y toma de decisiones.
6. No inventes información no respaldada. Respeta las restricciones de herramientas pedagógicas.`;

    const prompt = `Unidad: ${unit.title}
Lecciones que componen la unidad:
${unitLessons.map(l => `- ID: ${l.id} | ${l.title}`).join("\n")}

Conceptos del Curso en la Unidad:
${unitCourseItems.map(item => {
  const alias = reverseAliasesMap[item.id];
  const lessons = (item.evidence || []).map(ev => ev.lessonId).join(", ");
  return `Alias: ${alias} | Tipo: ${item.type} | Importancia: ${item.importance} | Lecciones de origen: [${lessons}]
Título: ${item.title}
Explicación: ${item.explanation}`;
}).join("\n\n")}

Relaciones de Conocimiento:
${unitRelations.length > 0 ? unitRelations.map(rel => {
  const relAlias = reverseRelAliasesMap[rel.id];
  const srcAlias = reverseAliasesMap[rel.sourceItemId];
  const tgtAlias = reverseAliasesMap[rel.targetItemId];
  return `Alias: ${relAlias} | ${srcAlias} -> (${rel.relationType}) -> ${tgtAlias}: ${rel.description}`;
}).join("\n") : "No se registraron relaciones explícitas inter-conceptos."}`;

    try {
      const activeProvider = activeProviderOverride || globalMockReviewProvider || createDefaultReviewProvider();
      const aiResponse = await activeProvider(prompt, systemInstruction);

      const normalizedAIResponse = normalizeReviewAIResponse(
        aiResponse,
        unitCourseItems,
        aliasesMap,
        relAliasesMap,
        unitRelations,
        hasMultiLesson,
        existingLessonSignatures
      );

      // Validación estricta del payload de IA
      const validation = validateReviewPackageAIResponse(
        normalizedAIResponse,
        unitCourseItems,
        aliasesMap,
        relAliasesMap,
        hasMultiLesson,
        unitRelations
      );

      if (!validation.isValid) {
        basePackage.errorMessage = `Error en validación del paquete de repaso: ${validation.errors.join(" | ")}`;
        return basePackage;
      }

      // Convertir aliases a IDs reales y asignar metadatos de actividad de repaso
      const activities: ReviewActivity[] = [];

      const mapAliasesToIds = (aliases: string[]): string[] => {
        return aliases.map(a => aliasesMap[a]).filter(Boolean);
      };

      const mapRelAliasesToIds = (aliases?: string[]): string[] | undefined => {
        if (!aliases) return undefined;
        return aliases.map(a => relAliasesMap[a]).filter(Boolean);
      };

      const getLessonsForItems = (itemIds: string[]): string[] => {
        const lessonSet = new Set<string>();
        itemIds.forEach(id => {
          const item = unitCourseItems.find(k => k.id === id);
          if (item?.evidence) {
            item.evidence.forEach(ev => lessonSet.add(ev.lessonId));
          }
        });
        return Array.from(lessonSet);
      };

      let actIndex = 1;

      // 1. Flashcards
      (normalizedAIResponse.flashcards || []).forEach(fc => {
        const itemIds = mapAliasesToIds(fc.courseKnowledgeAliases);
        activities.push({
          id: `rev-act-fc-${actIndex++}`,
          packageId: basePackage.id,
          scope: "unit",
          unitId: unit.id,
          kind: "flashcard",
          tool: "flashcards",
          evalLevel: fc.evalLevel,
          courseKnowledgeItemIds: itemIds,
          lessonIds: getLessonsForItems(itemIds),
          relationIds: mapRelAliasesToIds(fc.relationAliases),
          difficulty: fc.difficulty,
          front: fc.front,
          back: fc.back,
          hint: fc.hint,
          mnemonic: fc.mnemonic
        });
      });

      // 2. Quizzes
      (normalizedAIResponse.quizzes || []).forEach(qz => {
        const itemIds = mapAliasesToIds(qz.courseKnowledgeAliases);
        activities.push({
          id: `rev-act-qz-${actIndex++}`,
          packageId: basePackage.id,
          scope: "unit",
          unitId: unit.id,
          kind: "quiz",
          tool: "quiz",
          evalLevel: qz.evalLevel,
          courseKnowledgeItemIds: itemIds,
          lessonIds: getLessonsForItems(itemIds),
          relationIds: mapRelAliasesToIds(qz.relationAliases),
          difficulty: qz.difficulty,
          question: qz.question,
          options: qz.options,
          correctIndex: qz.correctIndex,
          explanation: qz.explanation,
          topic: qz.topic,
          scenario: qz.scenario
        });
      });

      // 3. Matches
      (normalizedAIResponse.matches || []).forEach(mt => {
        const itemIds = mapAliasesToIds(mt.courseKnowledgeAliases);
        activities.push({
          id: `rev-act-mt-${actIndex++}`,
          packageId: basePackage.id,
          scope: "unit",
          unitId: unit.id,
          kind: "match",
          tool: "arcade",
          evalLevel: mt.evalLevel,
          courseKnowledgeItemIds: itemIds,
          lessonIds: getLessonsForItems(itemIds),
          relationIds: mapRelAliasesToIds(mt.relationAliases),
          difficulty: mt.difficulty,
          term: mt.term,
          definition: mt.definition
        });
      });

      // 4. Speed
      (normalizedAIResponse.speedQuestions || []).forEach(sp => {
        const itemIds = mapAliasesToIds(sp.courseKnowledgeAliases);
        activities.push({
          id: `rev-act-sp-${actIndex++}`,
          packageId: basePackage.id,
          scope: "unit",
          unitId: unit.id,
          kind: "speed",
          tool: "arcade",
          evalLevel: sp.evalLevel,
          courseKnowledgeItemIds: itemIds,
          lessonIds: getLessonsForItems(itemIds),
          relationIds: mapRelAliasesToIds(sp.relationAliases),
          difficulty: sp.difficulty,
          statement: sp.statement,
          isTrue: sp.isTrue,
          explanation: sp.explanation
        });
      });

      // 5. Cloze
      (normalizedAIResponse.clozeItems || []).forEach(cl => {
        const itemIds = mapAliasesToIds(cl.courseKnowledgeAliases);
        activities.push({
          id: `rev-act-cl-${actIndex++}`,
          packageId: basePackage.id,
          scope: "unit",
          unitId: unit.id,
          kind: "cloze",
          tool: "arcade",
          evalLevel: cl.evalLevel,
          courseKnowledgeItemIds: itemIds,
          lessonIds: getLessonsForItems(itemIds),
          relationIds: mapRelAliasesToIds(cl.relationAliases),
          difficulty: cl.difficulty,
          sentenceWithBlank: cl.sentenceWithBlank,
          targetWord: cl.targetWord,
          distractors: cl.distractors,
          fullSentence: cl.fullSentence
        });
      });

      const coverage = calculateReviewCoverage(activities, unitCourseItems);

      return {
        ...basePackage,
        status: "ready",
        errorMessage: undefined,
        activities,
        coverage
      };
    } catch (err: any) {
      basePackage.errorMessage = `Excepción al procesar paquete de repaso: ${err.message || String(err)}`;
      return basePackage;
    }
  }
}
