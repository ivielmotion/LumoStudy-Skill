import {
  getCourseRepository,
  getCourseWriteRepository,
  getCourseIdForLesson
} from "../persistence/persistenceGateway";
import {
  consolidateLessonKnowledge,
  CourseKnowledgeAIProvider,
  CourseKnowledgeEngineOutput
} from "./courseKnowledgeEngine";
import type {
  KnowledgeItem,
  CourseKnowledge,
  KnowledgeRelation,
  Lesson
} from "../../src/types";
import { CourseMutex } from "../data/coursePersistenceLock";
import type { LessonAnalysisCheckpoint } from "./lessonAnalysisCheckpoint";

export interface ProcessLessonKnowledgeInput {
  lessonId: string;
  materialId: string;
  analysisResult: {
    summary: string;
    knowledgeItems: KnowledgeItem[];
  };
  validFragmentIds?: string[];
  provider: CourseKnowledgeAIProvider;
  signal?: AbortSignal;
  checkpoint?: LessonAnalysisCheckpoint;
}

/**
 * Procesa la consolidación de conocimiento de una lección y realiza el commit atómico.
 * Todo el flujo crítico se ejecuta serializado bajo un mutex por courseId.
 */
export async function processLessonKnowledge(input: ProcessLessonKnowledgeInput): Promise<void> {
  const { lessonId, materialId, analysisResult, validFragmentIds, provider, signal, checkpoint } = input;

  const courseId = await getCourseIdForLesson(lessonId);
  if (!courseId) {
    throw new Error(`No se pudo encontrar el courseId para la lección con id ${lessonId}`);
  }

  await CourseMutex.run(courseId, async () => {
    const courseRepo = getCourseRepository();
    const writeRepo = getCourseWriteRepository();

    // Leer el estado actual del CourseKnowledge y las relaciones DENTRO del lock
    const existingCourseKnowledge = await courseRepo.getCourseKnowledge(courseId);
    const existingRelations = await courseRepo.getKnowledgeRelations(courseId);

    // Consolidar usando el motor de conocimiento en memoria
    const consolidationResult = await consolidateLessonKnowledge(
      {
        courseId,
        lessonId,
        lessonKnowledgeItems: analysisResult.knowledgeItems,
        existingCourseKnowledge,
        existingRelations,
        validFragmentIds
      },
      provider,
      signal,
      checkpoint
    );

    signal?.throwIfAborted();
    // Guardar el estado consolidado de la lección, conocimiento, relaciones y material en una única operación atómica
    await writeRepo.commitLessonAndCourseKnowledge(
      courseId,
      lessonId,
      analysisResult.summary,
      analysisResult.knowledgeItems,
      consolidationResult.courseKnowledge,
      consolidationResult.relations,
      materialId,
      "ready"
    );
  });
}

/**
 * Reconstruye el CourseKnowledge de un curso a partir de las lecciones existentes ordenadas.
 * Se ejecuta bajo el mutex por courseId.
 */
export async function bootstrapCourseKnowledge(
  courseId: string,
  provider: CourseKnowledgeAIProvider
): Promise<CourseKnowledgeEngineOutput> {
  return CourseMutex.run(courseId, async () => {
    const courseRepo = getCourseRepository();
    const writeRepo = getCourseWriteRepository();

    // 1. Obtener todas las unidades del curso ordenadas
    const units = await courseRepo.getUnits(courseId);

    // 2. Obtener todas las lecciones en su orden real
    const orderedLessons: Lesson[] = [];
    for (const unit of units) {
      const lessons = await courseRepo.getLessons(courseId, unit.id);
      orderedLessons.push(...lessons);
    }

    // 3. Comenzar desde CourseKnowledge y relaciones vacíos
    let currentKnowledge: CourseKnowledge = {
      courseId,
      items: [],
      updatedAt: new Date().toISOString()
    };
    let currentRelations: KnowledgeRelation[] = [];

    // 4. Procesar secuencialmente cada lección
    for (const lesson of orderedLessons) {
      if (!lesson.knowledgeItems || lesson.knowledgeItems.length === 0) {
        continue;
      }

      const result = await consolidateLessonKnowledge(
        {
          courseId,
          lessonId: lesson.id,
          lessonKnowledgeItems: lesson.knowledgeItems,
          existingCourseKnowledge: currentKnowledge,
          existingRelations: currentRelations
        },
        provider
      );

      currentKnowledge = result.courseKnowledge;
      currentRelations = result.relations;
    }

    // 5. Guardar el nuevo CourseKnowledge y sus relaciones
    await writeRepo.replaceCourseKnowledge(courseId, currentKnowledge, currentRelations);

    return {
      courseKnowledge: currentKnowledge,
      relations: currentRelations
    };
  });
}
