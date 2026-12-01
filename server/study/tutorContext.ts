import { 
  Course, 
  CourseUnit, 
  Lesson, 
  CourseKnowledge, 
  KnowledgeRelation, 
  CoursePracticeAggregate, 
  StudyPackage, 
  StudySession, 
  TutorStudyContext, 
  TutorKnowledgeContextItem, 
  TutorSupportContextItem,
  KnowledgeMasterySnapshot,
  TutorStudyContextRequest,
  TutorCitation
} from "../../src/types";
import { splitCourseKnowledgeForLesson } from "./learningDesignScope";

/**
 * Helper puro para validar si el fingerprint del paquete coincide con el esperado.
 */
export function isPackageFingerprintValid(
  studyPackage: StudyPackage,
  expectedFingerprint: string
): boolean {
  return studyPackage.sourceKnowledgeFingerprint === expectedFingerprint;
}

/**
 * Parser y validador en runtime para TutorStudyContextRequest.
 */
export function parseTutorStudyContextRequest(input: unknown): TutorStudyContextRequest {
  if (typeof input !== "object" || input === null) {
    throw new Error("La petición de contexto de estudio debe ser un objeto no nulo.");
  }

  const reqObj = input as any;
  const { courseId, lessonId, packageId, session } = reqObj;

  if (typeof courseId !== "string" || courseId.trim() === "") {
    throw new Error("El campo 'courseId' es obligatorio y debe ser un string no vacío.");
  }
  if (typeof lessonId !== "string" || lessonId.trim() === "") {
    throw new Error("El campo 'lessonId' es obligatorio y debe ser un string no vacío.");
  }

  let parsedPackageId: string | undefined = undefined;
  if (packageId !== undefined) {
    if (typeof packageId !== "string" || packageId.trim() === "") {
      throw new Error("El campo 'packageId' debe ser un string no vacío.");
    }
    parsedPackageId = packageId;
  }

  let parsedSession: StudySession | undefined = undefined;
  if (session !== undefined) {
    if (typeof session !== "object" || session === null) {
      throw new Error("El campo 'session' debe ser un objeto válido.");
    }
    const { id, packageId: sessPkgId, sequence, createdAt, activityIds, selectedKnowledgeItemIds, uncoveredKnowledgeItemIds } = session;

    if (typeof id !== "string" || id.trim() === "") {
      throw new Error("El campo 'session.id' es obligatorio y debe ser un string no vacío.");
    }
    if (typeof sessPkgId !== "string" || sessPkgId.trim() === "") {
      throw new Error("El campo 'session.packageId' es obligatorio y debe ser un string no vacío.");
    }
    if (typeof sequence !== "number" || !Number.isInteger(sequence)) {
      throw new Error("El campo 'session.sequence' es obligatorio y debe ser un número entero.");
    }
    if (typeof createdAt !== "string" || createdAt.trim() === "") {
      throw new Error("El campo 'session.createdAt' es obligatorio y debe ser un string no vacío.");
    }

    if (!Array.isArray(activityIds)) {
      throw new Error("El campo 'session.activityIds' es obligatorio y debe ser un array.");
    }
    activityIds.forEach((actId: any) => {
      if (typeof actId !== "string" || actId.trim() === "") {
        throw new Error("Cada elemento de 'session.activityIds' debe ser un string no vacío.");
      }
    });

    if (!Array.isArray(selectedKnowledgeItemIds)) {
      throw new Error("El campo 'session.selectedKnowledgeItemIds' es obligatorio y debe ser un array.");
    }
    selectedKnowledgeItemIds.forEach((kId: any) => {
      if (typeof kId !== "string" || kId.trim() === "") {
        throw new Error("Cada elemento de 'session.selectedKnowledgeItemIds' debe ser un string no vacío.");
      }
    });

    if (!Array.isArray(uncoveredKnowledgeItemIds)) {
      throw new Error("El campo 'session.uncoveredKnowledgeItemIds' es obligatorio y debe ser un array.");
    }
    uncoveredKnowledgeItemIds.forEach((kId: any) => {
      if (typeof kId !== "string" || kId.trim() === "") {
        throw new Error("Cada elemento de 'session.uncoveredKnowledgeItemIds' debe ser un string no vacío.");
      }
    });

    parsedSession = {
      id,
      packageId: sessPkgId,
      sequence,
      createdAt,
      activityIds,
      selectedKnowledgeItemIds,
      uncoveredKnowledgeItemIds
    };
  }

  return {
    courseId,
    lessonId,
    packageId: parsedPackageId,
    session: parsedSession
  };
}

/**
 * Validador puro para estructurar y normalizar las citas del Tutor Spark.E.
 */
export function validateTutorCitations(
  citations: any,
  validKnowledgeItemIds: string[]
): TutorCitation[] {
  if (citations === undefined || citations === null) {
    return [];
  }
  if (!Array.isArray(citations)) {
    throw new Error("Citations debe ser un array.");
  }

  return citations.map((c: any) => {
    if (typeof c !== "object" || c === null) {
      throw new Error("Cada cita debe ser un objeto.");
    }
    if (typeof c.quote !== "string" || c.quote.trim() === "") {
      throw new Error("Cada cita debe contener una propiedad 'quote' de tipo string no vacía.");
    }
    if (typeof c.section !== "string" || c.section.trim() === "") {
      throw new Error("Cada cita debe contener una propiedad 'section' de tipo string no vacía.");
    }

    let courseKnowledgeItemIds: string[] | undefined = undefined;
    const hasItemIds = Object.prototype.hasOwnProperty.call(c, "courseKnowledgeItemIds");
    if (hasItemIds) {
      if (!Array.isArray(c.courseKnowledgeItemIds)) {
        throw new Error("El campo 'courseKnowledgeItemIds' de la cita debe ser un array.");
      }
      c.courseKnowledgeItemIds.forEach((id: any) => {
        if (typeof id !== "string" || id.trim() === "") {
          throw new Error("Cada ID de CourseKnowledgeItem citado debe ser un string no vacío.");
        }
        if (!validKnowledgeItemIds.includes(id)) {
          throw new Error(`El concepto citado '${id}' no existe en el contexto estructurado actual del curso.`);
        }
      });
      courseKnowledgeItemIds = [...c.courseKnowledgeItemIds];
    }

    return {
      chunkId: typeof c.chunkId === "string" ? c.chunkId : undefined,
      quote: c.quote,
      section: c.section,
      courseKnowledgeItemIds
    };
  });
}

/**
 * Construye de forma pura, inmutable y determinista el contexto de estudio estructurado para el Tutor.
 */
export function buildTutorStudyContext(input: {
  course: Course;
  unit: CourseUnit;
  lesson: Lesson;
  courseKnowledge: CourseKnowledge;
  relations: KnowledgeRelation[];
  practice: CoursePracticeAggregate;
  snapshots: KnowledgeMasterySnapshot[];
  studyPackage?: StudyPackage;
  session?: StudySession;
}): TutorStudyContext {
  const { course, unit, lesson, courseKnowledge, relations, practice, studyPackage, session, snapshots } = input;

  // 1. Validaciones de consistencia
  if (courseKnowledge.courseId !== course.id) {
    throw new Error("El courseId del courseKnowledge no coincide con el del curso.");
  }
  if (practice.courseId !== course.id) {
    throw new Error("El courseId de las métricas agregadas no coincide con el del curso.");
  }
  if (unit.courseId !== course.id) {
    throw new Error(`La unidad '${unit.id}' no pertenece al curso '${course.id}'.`);
  }
  if (lesson.unitId !== unit.id) {
    throw new Error(`La lección '${lesson.id}' no pertenece a la unidad '${unit.id}'.`);
  }

  // Validaciones del paquete
  if (studyPackage) {
    if (studyPackage.courseId !== course.id) {
      throw new Error(`El paquete de estudio '${studyPackage.id}' pertenece a otro curso.`);
    }
    if (studyPackage.lessonId !== lesson.id) {
      throw new Error(`El paquete de estudio '${studyPackage.id}' pertenece a otra lección.`);
    }
    if (studyPackage.status !== "ready") {
      throw new Error(`El paquete de estudio '${studyPackage.id}' no se encuentra en estado 'ready'.`);
    }
    studyPackage.activities.forEach((act) => {
      if (!Array.isArray(act.knowledgeItemIds)) {
        throw new Error(`La actividad '${act.id}' posee un listado de knowledgeItemIds inválido.`);
      }
    });
  }

  // Validaciones de la sesión
  if (session) {
    if (!studyPackage) {
      throw new Error("Se proporcionó una sesión de estudio pero no un paquete asociado.");
    }
    if (session.packageId !== studyPackage.id) {
      throw new Error("El packageId de la sesión no coincide con el ID del paquete.");
    }
    // Verificar que los activityIds existan en el paquete
    session.activityIds.forEach((actId) => {
      const exists = studyPackage.activities.some(a => a.id === actId);
      if (!exists) {
        throw new Error(`La actividad seleccionada '${actId}' no existe en el paquete.`);
      }
    });
    // Verificar que los selectedKnowledgeItemIds existan en el paquete (guía o actividades)
    const packageItemsSet = new Set<string>([
      ...(studyPackage.coverage?.guideCoveredKnowledgeItemIds || [])
    ]);
    studyPackage.activities.forEach((act) => {
      act.knowledgeItemIds.forEach(id => packageItemsSet.add(id));
    });

    session.selectedKnowledgeItemIds.forEach((kId) => {
      if (!packageItemsSet.has(kId)) {
        throw new Error(`El concepto seleccionado '${kId}' en la sesión no existe en el paquete.`);
      }
    });
  }

  // 2. Mapear y ordenar conceptos del curso asociados a la lección por evidencia
  const relevantItems = courseKnowledge.items.filter((item) => {
    return item.evidence.some(ev => ev.lessonId === lesson.id);
  });

  // El Tutor recibe todo el contenido, pero solo los conceptos seleccionados
  // como esenciales exigen estado SRS. Componentes y ejemplos quedan como apoyo.
  const lessonRoles = splitCourseKnowledgeForLesson(relevantItems, lesson.id, studyPackage);
  const masteryItems = lessonRoles.essential;
  const supportingItems: TutorSupportContextItem[] = lessonRoles.supporting
    .map(item => ({
      id: item.id,
      title: item.title,
      explanation: item.explanation,
      importance: item.importance,
      scope: item.scope || "general",
      evidence: [...item.evidence]
    }))
    .sort((a, b) => a.id.localeCompare(b.id));

  const knowledgeItems: TutorKnowledgeContextItem[] = masteryItems.map((item) => {
    // Buscar el snapshot de maestría correspondiente de forma obligatoria
    const mastery = snapshots.find(s => s.courseKnowledgeItemId === item.id);
    if (!mastery) {
      throw new Error(`Falta el snapshot de maestría obligatorio para el concepto: ${item.id}`);
    }

    // Copiar y ordenar evidencias
    const sortedEvidence = [...item.evidence].sort((a, b) => {
      const lesComp = a.lessonId.localeCompare(b.lessonId);
      if (lesComp !== 0) return lesComp;
      return a.lessonKnowledgeItemId.localeCompare(b.lessonKnowledgeItemId);
    });

    return {
      id: item.id,
      title: item.title,
      explanation: item.explanation,
      importance: item.importance,
      scope: item.scope || "general",
      evidence: sortedEvidence,
      mastery: { ...mastery }
    };
  });

  // Ordenar conceptos por ID
  knowledgeItems.sort((a, b) => a.id.localeCompare(b.id));

  // 3. Obtener y ordenar relaciones asociadas al curso
  const validItemIds = new Set(courseKnowledge.items.map(i => i.id));
  const filteredRelations = relations.filter((rel) => {
    return rel.courseId === course.id && validItemIds.has(rel.sourceItemId) && validItemIds.has(rel.targetItemId);
  });

  const sortedRelations = [...filteredRelations].sort((a, b) => {
    const srcComp = a.sourceItemId.localeCompare(b.sourceItemId);
    if (srcComp !== 0) return srcComp;
    const tgtComp = a.targetItemId.localeCompare(b.targetItemId);
    if (tgtComp !== 0) return tgtComp;
    const typeComp = a.relationType.localeCompare(b.relationType);
    if (typeComp !== 0) return typeComp;
    const idComp = a.id.localeCompare(b.id);
    if (idComp !== 0) return idComp;
    return (a.description || "").localeCompare(b.description || "");
  });

  // 4. Copiar y estructurar el paquete de forma ordenada
  let currentPackage: TutorStudyContext["currentPackage"] = undefined;
  if (studyPackage) {
    const sortedGuideIds = [...(studyPackage.coverage?.guideCoveredKnowledgeItemIds || [])].sort();
    const sortedActivities = studyPackage.activities.map((act) => {
      return {
        id: act.id,
        kind: act.kind,
        tool: act.tool,
        knowledgeItemIds: [...act.knowledgeItemIds].sort()
      };
    }).sort((a, b) => a.id.localeCompare(b.id));

    currentPackage = {
      id: studyPackage.id,
      lessonId: studyPackage.lessonId,
      status: "ready",
      guideKnowledgeItemIds: sortedGuideIds,
      activities: sortedActivities
    };
  }

  // 5. Copiar la sesión
  const currentSession: StudySession | undefined = session ? {
    id: session.id,
    packageId: session.packageId,
    sequence: session.sequence,
    activityIds: [...session.activityIds].sort(),
    selectedKnowledgeItemIds: [...session.selectedKnowledgeItemIds].sort(),
    uncoveredKnowledgeItemIds: [...(session.uncoveredKnowledgeItemIds || [])].sort(),
    createdAt: session.createdAt
  } : undefined;

  return {
    course: { ...course },
    unit: { ...unit },
    lesson: { ...lesson },
    knowledgeItems,
    supportingItems,
    relations: sortedRelations,
    practice: { ...practice },
    currentPackage,
    currentSession
  };
}

/**
 * Reduce el contexto antes de enviarlo al modelo. La entidad Lesson contiene
 * de nuevo todos sus KnowledgeItems y CoursePracticeAggregate puede abarcar
 * todo el curso; enviar ambas estructuras completas duplicaba información y
 * hacía que el Tutor tardara o fallara al responder.
 */
export { compactTutorStudyContext } from "./tutorPromptContext";
