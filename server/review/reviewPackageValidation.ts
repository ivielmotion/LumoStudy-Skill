import {
  CourseKnowledgeItem,
  KnowledgeRelation,
  ReviewPackageAIResponse,
  ReviewActivityAI,
  ReviewPackageCoverage,
  ReviewActivity
} from "../../src/types";

export interface ReviewValidationResult {
  isValid: boolean;
  errors: string[];
}

export function validateReviewPackageAIResponse(
  response: ReviewPackageAIResponse,
  unitCourseKnowledgeItems: CourseKnowledgeItem[],
  aliasesMap: Record<string, string>,
  relationAliasesMap: Record<string, string>,
  hasMultiLesson: boolean,
  unitRelations: KnowledgeRelation[] = []
): ReviewValidationResult {
  const errors: string[] = [];

  if (!response || typeof response !== "object") {
    return { isValid: false, errors: ["La respuesta de IA debe ser un objeto JSON válido."] };
  }

  const validAliasSet = new Set(Object.keys(aliasesMap));
  const validRelAliasSet = new Set(Object.keys(relationAliasesMap));
  const itemById = new Map(unitCourseKnowledgeItems.map(k => [k.id, k]));
  const relById = new Map(unitRelations.map(rel => [rel.id, rel]));

  const allActivitiesAI: ReviewActivityAI[] = [
    ...(response.flashcards || []),
    ...(response.quizzes || []),
    ...(response.matches || []),
    ...(response.speedQuestions || []),
    ...(response.clozeItems || [])
  ];

  if (allActivitiesAI.length === 0) {
    errors.push("El paquete de repaso no contiene ninguna actividad.");
  }

  // Validar cada actividad
  allActivitiesAI.forEach((act, idx) => {
    const prefix = `[Actividad ${idx + 1} (${act.kind})]`;

    if (!["recall", "connection", "application"].includes(act.evalLevel)) {
      errors.push(`${prefix} Nivel de evaluación inválido: '${act.evalLevel}'.`);
    }

    if (!Array.isArray(act.courseKnowledgeAliases) || act.courseKnowledgeAliases.length === 0) {
      errors.push(`${prefix} Debe contener al menos un alias en 'courseKnowledgeAliases'.`);
      return;
    }

    // Comprobar aliases válidos
    const invalidAliases = act.courseKnowledgeAliases.filter(a => !validAliasSet.has(a));
    if (invalidAliases.length > 0) {
      errors.push(`${prefix} Contiene aliases de conocimiento no reconocidos: ${invalidAliases.join(", ")}.`);
    }

    const realItems = act.courseKnowledgeAliases
      .map(alias => aliasesMap[alias])
      .map(id => itemById.get(id))
      .filter((k): k is CourseKnowledgeItem => Boolean(k));

    const distinctItemIds = new Set(realItems.map(item => item.id));
    const distinctLessons = new Set(
      realItems.flatMap(k => (k.evidence || []).map(ev => ev.lessonId))
    );

    // Comprobar aliases de relaciones
    if (act.relationAliases && act.relationAliases.length > 0) {
      const invalidRel = act.relationAliases.filter(r => !validRelAliasSet.has(r));
      if (invalidRel.length > 0) {
        errors.push(`${prefix} Contiene aliases de relación no reconocidos: ${invalidRel.join(", ")}.`);
      } else {
        for (const relAlias of act.relationAliases) {
          const relId = relationAliasesMap[relAlias];
          if (relId) {
            const rel = relById.get(relId);
            if (rel && (!distinctItemIds.has(rel.sourceItemId) || !distinctItemIds.has(rel.targetItemId))) {
              errors.push(`${prefix} La relación '${relAlias}' conecta conceptos que no forman parte de la actividad.`);
            }
          }
        }
      }
    }

    // Validar restricciones de herramientas pedagógicas
    realItems.forEach(item => {
      if (["method", "process"].includes(item.type) && ["match", "cloze"].includes(act.kind)) {
        errors.push(`${prefix} El tipo '${item.type}' no es compatible con '${act.kind}'.`);
      }
      if (["example", "case_study"].includes(item.type) && ["match", "cloze", "speed"].includes(act.kind)) {
        errors.push(`${prefix} El tipo '${item.type}' no es compatible con '${act.kind}'.`);
      }
    });

    // Validar regla estricta de conexión
    if (act.evalLevel === "connection") {
      if (distinctItemIds.size < 2) {
        errors.push(`${prefix} Las actividades de conexión requieren al menos dos conceptos distintos.`);
      } else if (hasMultiLesson && distinctLessons.size < 2) {
        errors.push(`${prefix} Las actividades de conexión en unidades multi-lección deben relacionar conceptos respaldados por distintas lecciones.`);
      }
    }

    // Validar regla estricta de aplicación
    if (act.evalLevel === "application") {
      if (distinctItemIds.size < 2) {
        errors.push(`${prefix} Las actividades de aplicación requieren al menos dos conceptos distintos.`);
      } else if (hasMultiLesson && distinctLessons.size < 2) {
        errors.push(`${prefix} Las actividades de aplicación en unidades multi-lección deben integrar conceptos de distintas lecciones.`);
      }
    }

    // Validaciones específicas de estructura de cada kind
    switch (act.kind) {
      case "flashcard":
        if (!act.front || !act.back) errors.push(`${prefix} Flashcard requiere 'front' y 'back'.`);
        break;
      case "quiz":
        if (!act.question || !Array.isArray(act.options) || act.options.length !== 4) {
          errors.push(`${prefix} Quiz requiere 'question' y exactamente 4 'options'.`);
        }
        if (typeof act.correctIndex !== "number" || act.correctIndex < 0 || act.correctIndex > 3) {
          errors.push(`${prefix} Quiz requiere 'correctIndex' entre 0 y 3.`);
        }
        break;
      case "match":
        if (!act.term || !act.definition) errors.push(`${prefix} Match requiere 'term' y 'definition'.`);
        break;
      case "speed":
        if (!act.statement || typeof act.isTrue !== "boolean") {
          errors.push(`${prefix} Speed requiere 'statement' e 'isTrue' booleano.`);
        }
        break;
      case "cloze":
        if (!act.sentenceWithBlank || !act.sentenceWithBlank.includes("[BLANK]") || !act.targetWord) {
          errors.push(`${prefix} Cloze requiere 'sentenceWithBlank' conteniendo '[BLANK]' y 'targetWord'.`);
        }
        break;
    }
  });

  return {
    isValid: errors.length === 0,
    errors
  };
}

/**
 * Calcula la cobertura del paquete de repaso respecto a los conceptos de la unidad.
 */
export function calculateReviewCoverage(
  activities: ReviewActivity[],
  unitCourseKnowledgeItems: CourseKnowledgeItem[]
): ReviewPackageCoverage {
  const totalItemIds = unitCourseKnowledgeItems.map(k => k.id);
  const criticalItemIds = unitCourseKnowledgeItems.filter(k => k.importance === "critical").map(k => k.id);
  const highItemIds = unitCourseKnowledgeItems.filter(k => k.importance === "high").map(k => k.id);

  const coveredSet = new Set<string>();
  const byEvalLevel = {
    recall: new Set<string>(),
    connection: new Set<string>(),
    application: new Set<string>()
  };

  const byLesson: Record<string, Set<string>> = {};

  activities.forEach(act => {
    act.courseKnowledgeItemIds.forEach(kId => {
      coveredSet.add(kId);
      if (byEvalLevel[act.evalLevel]) {
        byEvalLevel[act.evalLevel].add(kId);
      }
    });

    act.lessonIds.forEach(lId => {
      if (!byLesson[lId]) byLesson[lId] = new Set<string>();
      act.courseKnowledgeItemIds.forEach(kId => byLesson[lId].add(kId));
    });
  });

  const coveredCourseKnowledgeItemIds = Array.from(coveredSet);
  const uncoveredCourseKnowledgeItemIds = totalItemIds.filter(id => !coveredSet.has(id));

  const byLessonArrays: Record<string, string[]> = {};
  for (const lId of Object.keys(byLesson)) {
    byLessonArrays[lId] = Array.from(byLesson[lId]);
  }

  return {
    totalCourseKnowledgeItemIds: totalItemIds,
    criticalCourseKnowledgeItemIds: criticalItemIds,
    highCourseKnowledgeItemIds: highItemIds,
    coveredCourseKnowledgeItemIds,
    uncoveredCourseKnowledgeItemIds,
    byEvalLevel: {
      recall: Array.from(byEvalLevel.recall),
      connection: Array.from(byEvalLevel.connection),
      application: Array.from(byEvalLevel.application)
    },
    byLesson: byLessonArrays
  };
}
