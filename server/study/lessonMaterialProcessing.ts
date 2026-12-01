import type { Lesson, SourceMaterial } from "../../src/types";
import type { LessonAnalysisCheckpoint } from "../knowledge/lessonAnalysisCheckpoint";
import { getActiveModel } from "../knowledge/modelConfig";
import { createHash } from "node:crypto";
import { analyzeLesson, getAIProvider, segmentText } from "../knowledge/lessonAnalyzer";
import { processLessonKnowledge } from "../knowledge/courseKnowledgeOrchestrator";
import { getCourseRepository, getCourseWriteRepository } from "../persistence/persistenceGateway";
import { generateAndSaveStudyPackage, getLessonById, studyPackageRuntimeCache } from "../routes/courseStudySupport";
import { createAndSaveStudySession } from "./lessonStudySession";

type MaterialStage = "fragments" | "analysis" | "knowledge" | "activities";

export class LessonMaterialProcessingError extends Error {
  constructor(public readonly stage: MaterialStage, public readonly materialId: string, cause: unknown) {
    super("No se pudo completar el procesamiento del material.", { cause });
  }
}

const live = {
  courseRepo: getCourseRepository,
  writeRepo: getCourseWriteRepository,
  analyze: analyzeLesson,
  consolidate: processLessonKnowledge,
  provider: getAIProvider,
  segment: segmentText,
  generatePackage: generateAndSaveStudyPackage,
  createSession: createAndSaveStudySession,
  getLesson: getLessonById,
  invalidateCache: (lessonId: string) => studyPackageRuntimeCache.delete(lessonId)
};

type ProcessingServices = Omit<typeof live, "courseRepo" | "writeRepo"> & {
  courseRepo: () => Pick<ReturnType<typeof getCourseRepository>, "getMaterialsForLesson" | "getFragmentsForLesson">;
  writeRepo: () => Pick<ReturnType<typeof getCourseWriteRepository>, "saveFragments" | "updateMaterialStatus">;
};

export async function processSavedLessonMaterial(
  { courseId, lesson, material, retry, signal, checkpoint, deferActivities }: {
    courseId: string; lesson: Lesson; material: SourceMaterial; retry: boolean; signal: AbortSignal;
    checkpoint?: LessonAnalysisCheckpoint;
    deferActivities?: () => Promise<boolean>;
  },
  services: ProcessingServices = live
) {
  const { id: lessonId } = lesson;
  const { id, title, fileName, uploadedAt } = material;
  const alreadyAnalyzed = !material.status || material.status === "ready";
  let stage: MaterialStage = alreadyAnalyzed ? "activities" : "fragments";
  let knowledgeSaved = alreadyAnalyzed;

  try {
    signal.throwIfAborted();
    if (!alreadyAnalyzed) {
      services.invalidateCache(lessonId);
      const courseRepo = services.courseRepo();
      const writeRepo = services.writeRepo();
      const materials = await courseRepo.getMaterialsForLesson(courseId, lessonId);
      const fragments = await courseRepo.getFragmentsForLesson(courseId, lessonId);
      if (!fragments.some(fragment => fragment.materialId === id)) {
        const newFragments = services.segment(id, lessonId, material.textContent);
        await writeRepo.saveFragments(courseId, lessonId, newFragments);
        fragments.push(...newFragments);
      }

      // Un archivo fallido de la misma lección se procesa solo cuando se reintenta.
      const readyById = new Map(materials
        .filter(item => item.id === id || !item.status || item.status === "ready")
        .map(item => [item.id, item]));
      const all = fragments.filter(fragment => readyById.has(fragment.materialId))
        .sort((a, b) => Number(b.materialId === id) - Number(a.materialId === id)
          || a.order - b.order || a.id.localeCompare(b.id));
      const sources = [...new Set(all.map(fragment => fragment.materialId))]
        .map(materialId => ({ materialId, fileName: readyById.get(materialId)!.fileName }));
      const fragmentIds = all.map(fragment => fragment.id);

      stage = "analysis";
      const provider = services.provider();
      signal.throwIfAborted();
      // Aliases are assigned by position, so a change anywhere in the source set invalidates old checkpoints.
      const revision = checkpoint && createHash("sha256")
        .update(JSON.stringify([getActiveModel(), sources, all])).digest("hex");
      const documentCheckpoint: LessonAnalysisCheckpoint | undefined = checkpoint && {
        run: (step, input, compute) => checkpoint.run(step, [revision, input], compute)
      };
      const analysisResult = await services.analyze({
        lessonId, fileName, validFragmentIds: fragmentIds, sourceMaterials: sources, sourceFragments: all,
        textContent: all.map(fragment => `[FRAGMENT_ID: ${fragment.id}]\n${fragment.text}\n[END_FRAGMENT]`).join("\n\n")
      }, provider, signal, documentCheckpoint);

      stage = "knowledge";
      signal.throwIfAborted();
      await services.consolidate({
        lessonId, materialId: id, analysisResult, validFragmentIds: fragmentIds, provider, signal,
        checkpoint: documentCheckpoint
      });
      knowledgeSaved = true;
    }

    stage = "activities";
    signal.throwIfAborted();
    if (!alreadyAnalyzed && await deferActivities?.()) return { stage: "queued-activities" as const };
    const studyPackage = await services.generatePackage(courseId, lessonId, true, retry, signal, checkpoint);
    let preparedSession;
    if (!retry && studyPackage.status === "ready") {
      try {
        preparedSession = (await services.createSession(courseId, lessonId)).session;
      } catch {
        console.warn("[Material] No se pudo preparar la primera sesión.");
      }
    }

    const updatedLesson = await services.getLesson(courseId, lessonId);
    if (!updatedLesson) throw new Error("La lección ya no está disponible.");
    return {
      success: true,
      material: { id, title, fileName, uploadedAt },
      lesson: updatedLesson,
      studyPackage,
      studySession: preparedSession,
      stage: studyPackage.status === "ready" ? "complete" : "activities"
    };
  } catch (error) {
    if (!knowledgeSaved && error instanceof Error && error.name === "TimeoutError" && signal.aborted) {
      throw new LessonMaterialProcessingError(stage, id, error);
    }
    if (!knowledgeSaved) {
      try {
        // Un commit confirmado en la base prevalece si se perdió su respuesta HTTP.
        await services.writeRepo().updateMaterialStatus(courseId, id, "error", "processing");
      } catch {
        console.warn("[Material] No se pudo registrar el error de procesamiento.");
      }
    }
    throw new LessonMaterialProcessingError(stage, id, error);
  }
}
