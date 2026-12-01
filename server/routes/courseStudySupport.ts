import { StudyPackageGenerator, calculateLessonFingerprint, GENERATOR_VERSION } from "../study/studyPackageGenerator";
import { CourseMutex } from "../data/coursePersistenceLock";
import { getCourseRepository, getCourseWriteRepository, getCourseIdForLesson } from "../persistence/persistenceGateway";
import { Lesson, StudyPackage, SRSSummary } from "../../src/types";
import { filterCourseKnowledgeToEssential } from "../study/learningDesignScope";
import { invalidateSmaExamForUnit } from "../sma/invalidation";

// Reutiliza en memoria el paquete que acaba de prepararse. La base de datos
// sigue siendo la fuente permanente; esta caché solo evita repetir lecturas
// lentas durante la navegación inmediata del usuario.
export const studyPackageRuntimeCache = new Map<string, StudyPackage>();
export const lessonCourseRuntimeCache = new Map<string, string>();

export async function resolveCourseIdForLesson(lessonId: string): Promise<string | undefined> {
  const cachedCourseId = lessonCourseRuntimeCache.get(lessonId);
  if (cachedCourseId) return cachedCourseId;

  const courseId = await getCourseIdForLesson(lessonId);
  if (courseId) lessonCourseRuntimeCache.set(lessonId, courseId);
  return courseId;
}

// --- HELPERS INTERNOS ASÍNCRONOS ---
export async function getLessonById(courseId: string, lessonId: string): Promise<Lesson | undefined> {
  const courseRepo = getCourseRepository();
  // La lección ya tiene un identificador único. Buscar primero de forma
  // directa evita recorrer todas las unidades y lecciones por red.
  return courseRepo.getLesson(courseId, lessonId);
}

export async function findLesson(lessonId: string): Promise<{ lesson: Lesson; courseId: string } | undefined> {
  const courseId = await resolveCourseIdForLesson(lessonId);
  if (!courseId) return undefined;
  const lesson = await getLessonById(courseId, lessonId);
  if (!lesson) return undefined;
  return { lesson, courseId };
}

export async function invalidateSmaExamAfterUnitChange(courseId: string, unitId: string): Promise<void> {
  try {
    await invalidateSmaExamForUnit(courseId, unitId);
  } catch (error) {
    // The hierarchy mutation already succeeded. The workspace performs a
    // second structural check, so a temporary invalidation failure cannot
    // leave the old package usable silently.
    console.error("No se pudo marcar como desactualizado el examen SMA:", error);
  }
}

export async function getSrsPriorityLessonKnowledgeItemIds(
  courseId: string,
  lessonId: string
): Promise<Set<string>> {
  const repo = getCourseRepository();
  const [summary, courseKnowledge] = await Promise.all([
    getScopedSRSSummary(courseId, "default-profile", undefined, lessonId),
    repo.getCourseKnowledge(courseId)
  ]);
  const dueConceptIds = new Set(
    summary.items
      .filter(item => item.status === "new" || item.status === "due")
      .map(item => item.courseKnowledgeItemId)
  );
  const priorityIds = new Set<string>();
  for (const item of courseKnowledge?.items || []) {
    if (!dueConceptIds.has(item.id)) continue;
    for (const evidence of item.evidence || []) {
      if (evidence.lessonId === lessonId) priorityIds.add(evidence.lessonKnowledgeItemId);
    }
    if (item.id === lessonId) priorityIds.add(item.id);
  }
  return priorityIds;
}

export async function getScopedSRSSummary(
  courseId: string,
  profileId: string,
  unitId?: string,
  lessonId?: string
): Promise<SRSSummary> {
  const repo = getCourseRepository();
  const summary = await repo.getSRSSummary(courseId, profileId);
  if (!unitId && !lessonId) return summary;

  const [courseKnowledge, studyPackages] = await Promise.all([
    repo.getCourseKnowledge(courseId),
    repo.getStudyPackagesForCourse(courseId)
  ]);
  const allowedLessonIds = new Set<string>();

  if (lessonId) {
    const lesson = await repo.getLesson(courseId, lessonId);
    if (lesson && (!unitId || lesson.unitId === unitId)) {
      allowedLessonIds.add(lesson.id);
    }
  } else if (unitId) {
    const lessons = await repo.getLessons(courseId, unitId);
    for (const lesson of lessons) allowedLessonIds.add(lesson.id);
  }

  const scopedCourseKnowledge = courseKnowledge
    ? filterCourseKnowledgeToEssential(courseKnowledge, studyPackages, allowedLessonIds)
    : undefined;
  const allowedCourseKnowledgeItemIds = new Set(
    scopedCourseKnowledge?.items.map(item => item.id) || []
  );
  const scopedItems = summary.items.filter(item =>
    allowedCourseKnowledgeItemIds.has(item.courseKnowledgeItemId)
  );
  const dueItems = scopedItems.filter(item => item.status === "due" || item.status === "new");
  const nextDueAt = dueItems
    .map(item => item.nextReviewAt)
    .filter(Boolean)
    .sort()[0];

  return {
    ...summary,
    totalConcepts: scopedItems.length,
    newCount: scopedItems.filter(item => item.status === "new").length,
    dueCount: dueItems.length,
    learningCount: scopedItems.filter(item => item.status === "learning").length,
    masteredCount: scopedItems.filter(item => item.status === "mastered").length,
    nextDueAt,
    items: scopedItems
  };
}

export async function getLessonContextAndFingerprint(
  lessonId: string,
  knownCourseId?: string,
  generatorVersion: string = GENERATOR_VERSION
) {
  const courseId = knownCourseId || await resolveCourseIdForLesson(lessonId);
  if (!courseId) {
    throw new Error(`No se pudo obtener el ID de curso para la lección: ${lessonId}`);
  }
  const courseRepo = getCourseRepository();
  const [lesson, courseKnowledge, allRelations] = await Promise.all([
    getLessonById(courseId, lessonId),
    courseRepo.getCourseKnowledge(courseId),
    courseRepo.getKnowledgeRelations(courseId)
  ]);
  if (!lesson) {
    throw new Error(`Lección no encontrada: ${lessonId}`);
  }

  const contextItems = courseKnowledge
    ? courseKnowledge.items.filter(item => item.evidence.some(ev => ev.lessonId === lessonId))
    : [];

  const contextItemIds = new Set(contextItems.map(item => item.id));
  const contextRelations = allRelations.filter(rel =>
    rel.originLessonId === lessonId ||
    contextItemIds.has(rel.sourceItemId) ||
    contextItemIds.has(rel.targetItemId)
  );

  const fingerprint = calculateLessonFingerprint(
    lesson.knowledgeItems || [],
    contextItems,
    contextRelations,
    generatorVersion
  );

  return { fingerprint, contextItems, contextRelations, courseId, lesson };
}

/**
 * Prepara y guarda las actividades antes de que el usuario abra la lección.
 * Así la entrada al modo de estudio no depende de una llamada de IA en ese momento.
 */
export async function generateAndSaveStudyPackage(
  courseId: string,
  lessonId: string,
  cacheForImmediateNavigation = false,
  reuseCurrent = false,
  signal?: AbortSignal,
  checkpoint?: import("../knowledge/lessonAnalysisCheckpoint").LessonAnalysisCheckpoint
): Promise<StudyPackage> {
  return CourseMutex.run("study-package:" + lessonId, async () => {
    const courseRepo = getCourseRepository();
    const [initialContext, previousPackage] = await Promise.all([
      getLessonContextAndFingerprint(lessonId, courseId),
      courseRepo.getStudyPackage(courseId, lessonId)
    ]);
    if (reuseCurrent && previousPackage?.status === "ready" &&
        previousPackage.generatorVersion === GENERATOR_VERSION &&
        previousPackage.sourceKnowledgeFingerprint === initialContext.fingerprint) {
      if (cacheForImmediateNavigation) studyPackageRuntimeCache.set(lessonId, previousPackage);
      return previousPackage;
    }
    const generator = new StudyPackageGenerator();

    const generatedPackage = await generator.generate(
      courseId,
      lessonId,
      initialContext.lesson.knowledgeItems || [],
      initialContext.contextItems,
      initialContext.contextRelations,
      initialContext.fingerprint,
      signal,
      checkpoint
    );

    const finalContext = await getLessonContextAndFingerprint(lessonId, courseId);
    if (finalContext.fingerprint !== initialContext.fingerprint) {
      generatedPackage.status = "stale";
      generatedPackage.sourceKnowledgeFingerprint = finalContext.fingerprint;
      generatedPackage.errorMessage = "El conocimiento de la lección cambió durante la generación.";
    }

    signal?.throwIfAborted();
    const writeRepo = getCourseWriteRepository();
    const shouldPreservePreviousReady = generatedPackage.status !== "ready" && previousPackage?.status === "ready";
    if (!shouldPreservePreviousReady) {
      await writeRepo.saveStudyPackage(courseId, generatedPackage);
    }
    if (cacheForImmediateNavigation && generatedPackage.status === "ready") {
      studyPackageRuntimeCache.set(lessonId, generatedPackage);
    } else if (cacheForImmediateNavigation && shouldPreservePreviousReady && previousPackage) {
      studyPackageRuntimeCache.set(lessonId, previousPackage);
    }
    return generatedPackage;
  });
}

/**
 * Comprobación rápida para el caso normal: si el paquete se generó después
 * del último material válido, no hace falta reconstruir todo el conocimiento
 * del curso solo para abrir una lección.
 */
export async function isStudyPackageFreshForMaterials(
  courseId: string,
  lessonId: string,
  studyPackage: StudyPackage
): Promise<boolean> {
  if (
    studyPackage.status !== "ready" ||
    !studyPackage.generatedAt ||
    studyPackage.generatorVersion !== GENERATOR_VERSION
  ) return false;

  const materials = await getCourseRepository().getMaterialsForLesson(courseId, lessonId);
  if (materials.length === 0 || materials.some(material => material.status === "error")) return false;

  const latestMaterialAt = materials.reduce((latest, material) => {
    return material.uploadedAt > latest ? material.uploadedAt : latest;
  }, "");

  return latestMaterialAt <= studyPackage.generatedAt;
}

/**
 * Deja preparada la primera lección válida del curso seleccionado. No recorre
 * todos los cursos ni genera actividades: solo reutiliza un paquete ya
 * guardado para que el primer clic no tenga que esperar a la base de datos.
 */
export async function preloadFirstReadyStudyPackage(
  courseId: string,
  units: Array<{ lessons?: Array<{ id: string; materials?: Array<{ uploadedAt: string; status?: string }> }> }>,
  preferredLessonId?: string
): Promise<void> {
  const lessons = units.flatMap(unit => unit.lessons || []);
  const hasReadyMaterial = (candidate: { materials?: Array<{ status?: string }> }) =>
    candidate.materials?.some(material => !material.status || material.status === "ready");
  const lesson = lessons.find(candidate => candidate.id === preferredLessonId && hasReadyMaterial(candidate))
    || lessons.find(candidate => hasReadyMaterial(candidate));

  if (!lesson) return;

  const studyPackage = await getCourseRepository().getStudyPackage(courseId, lesson.id);
  if (!studyPackage || studyPackage.status !== "ready" || !studyPackage.generatedAt) return;
  // Nunca precargar un paquete generado con reglas antiguas. En particular,
  // los paquetes previos podían tratar ejemplos/casos como tarjetas SRS.
  if (studyPackage.generatorVersion !== GENERATOR_VERSION) return;

  const latestMaterialAt = (lesson.materials || []).reduce(
    (latest, material) => material.uploadedAt > latest ? material.uploadedAt : latest,
    ""
  );

  if (latestMaterialAt <= studyPackage.generatedAt) {
    studyPackageRuntimeCache.set(lesson.id, studyPackage);
  }
}

// --- ENDPOINTS ---

// Listar todos los cursos
