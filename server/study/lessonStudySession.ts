import crypto from "crypto";
import { CourseMutex } from "../data/coursePersistenceLock";
import { getCourseRepository, getCourseWriteRepository } from "../persistence/persistenceGateway";
import {
  getLessonContextAndFingerprint,
  getSrsPriorityLessonKnowledgeItemIds,
  isStudyPackageFreshForMaterials,
  studyPackageRuntimeCache
} from "../routes/courseStudySupport";
import { GENERATOR_VERSION } from "./studyPackageGenerator";
import { selectStudySessionActivities } from "./studySessionSelector";

export async function createAndSaveStudySession(courseId: string, lessonId: string) {
  return CourseMutex.run(courseId, async () => {
    const courseRepo = getCourseRepository();
    const writeRepo = getCourseWriteRepository();
    const cachedPackage = studyPackageRuntimeCache.get(lessonId);
    const pckg = await courseRepo.getStudyPackage(courseId, lessonId);

    if (cachedPackage && (!pckg || cachedPackage.id !== pckg.id)) {
      studyPackageRuntimeCache.delete(lessonId);
    }

    if (!pckg) {
      throw new Error("No existe un paquete de estudio para esta lección. Debe generarse primero.");
    }
    if (pckg.status !== "ready") {
      throw new Error(`El paquete de estudio no está listo. Estado actual: ${pckg.status}. Motivo: ${pckg.errorMessage || 'desconocido'}`);
    }

    const packageIsFresh = await isStudyPackageFreshForMaterials(courseId, lessonId, pckg);
    if (!packageIsFresh) {
      const contextData = await getLessonContextAndFingerprint(lessonId, courseId);
      if (
        pckg.generatorVersion !== GENERATOR_VERSION ||
        pckg.sourceKnowledgeFingerprint !== contextData.fingerprint
      ) {
        throw new Error("El paquete de estudio está desactualizado (stale). Debe regenerarse.");
      }
    }

    let deliveryState = await courseRepo.getDeliveryState(courseId, lessonId);
    if (!deliveryState || deliveryState.packageId !== pckg.id) {
      deliveryState = {
        packageId: pckg.id,
        lessonId,
        sequence: 0,
        deliveredActivityIds: [],
        activityExposureCount: {},
        knowledgeExposureCount: {},
        updatedAt: new Date().toISOString()
      };
    }

    deliveryState.sequence += 1;
    const srsPriorityIds = await getSrsPriorityLessonKnowledgeItemIds(courseId, lessonId);
    const studyOutcomes = await courseRepo.getStudyActivityOutcomes(courseId);
    const { selectedActivities, selectedKnowledgeItemIds } = selectStudySessionActivities(
        {
          studyPackage: pckg,
          deliveryState,
          outcomes: studyOutcomes,
          priorityKnowledgeItemIds: srsPriorityIds,
          maxActiveConcepts: 8
        }
      );
    if (selectedActivities.length === 0) {
      throw new Error("El paquete de estudio no contiene actividades.");
    }

    selectedActivities.forEach(act => {
      if (!deliveryState!.deliveredActivityIds.includes(act.id)) {
        deliveryState!.deliveredActivityIds.push(act.id);
      }
      deliveryState!.activityExposureCount[act.id] = (deliveryState!.activityExposureCount[act.id] || 0) + 1;
      act.knowledgeItemIds.forEach(id => {
        deliveryState!.knowledgeExposureCount[id] = (deliveryState!.knowledgeExposureCount[id] || 0) + 1;
      });
    });

    deliveryState.lastSessionAt = new Date().toISOString();
    deliveryState.updatedAt = new Date().toISOString();
    const session = {
      id: `session-${Date.now()}-${crypto.randomUUID().slice(0, 8)}`,
      packageId: pckg.id,
      sequence: deliveryState.sequence,
      activityIds: selectedActivities.map(a => a.id),
      selectedKnowledgeItemIds,
      uncoveredKnowledgeItemIds: pckg.coverage.totalKnowledgeItemIds.filter(id => !deliveryState!.knowledgeExposureCount[id]),
      createdAt: new Date().toISOString()
    };

    const [, persistedSession] = await Promise.all([
      writeRepo.saveDeliveryState(courseId, deliveryState),
      writeRepo.saveStudySession(courseId, lessonId, session)
    ]);

    return { success: true, session: persistedSession, deliveryState };
  });
}
