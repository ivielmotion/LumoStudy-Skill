import { Router, type Response } from "express";
import { CourseMutex } from "../data/coursePersistenceLock";
import { getCourseRepository, getCourseWriteRepository, getCourseIdForMaterial, getCourseIdForFragment } from "../persistence/persistenceGateway";
import { getSmaUnitIdForMaterial } from "../sma/invalidation";
import { enqueueMaterialJob, submitMaterialJob } from "../persistence/lessonMaterialJobRepository";
import { studyPackageRuntimeCache, findLesson, invalidateSmaExamAfterUnitChange } from "./courseStudySupport";
import { wakeMaterialQueue } from "../study/materialQueueDelivery";
import { sendMaterialJobStatus } from "./lessonMaterialJobStatus";

const router = Router();

router.post("/lessons/:lessonId/materials", async (req, res) => {
  const { lessonId } = req.params;
  const { fileName, fileType, fileContentBase64, textContent } = req.body ?? {};
  if (typeof fileName !== "string" || !fileName.trim()) {
    return res.status(400).json({ error: "El material necesita un nombre." });
  }
  if (fileType === "application/pdf" || /\.pdf$/i.test(fileName)) {
    return res.status(400).json({ error: "Esta versión admite archivos TXT; convierte el PDF a texto antes de subirlo." });
  }

  const extractedText = typeof textContent === "string" && textContent.trim()
    ? textContent
    : typeof fileContentBase64 === "string" ? Buffer.from(fileContentBase64, "base64").toString("utf-8") : "";
  if (extractedText.trim().length < 20) {
    return res.status(400).json({ error: "El material no contiene suficiente texto legible (mínimo 20 caracteres)." });
  }

  try {
    const resolved = await findLesson(lessonId);
    if (!resolved) return res.status(404).json({ error: "Lección no encontrada." });
    const material = await submitMaterialJob(
      resolved.courseId, lessonId, fileName, typeof fileType === "string" && fileType || "text/plain", extractedText
    );
    if (!material) return res.status(404).json({ error: "Lección no encontrada." });
    if (material.duplicate) {
      return res.status(409).json({ error: "DUPLICATE_MATERIAL", existingMaterialId: material.material_id });
    }
    await wakeMaterialQueue(lessonId, material.material_id);
    return res.status(202).json({ materialId: material.material_id, state: "queued" });
  } catch {
    return res.status(500).json({ error: "No se pudo guardar el TXT para procesarlo." });
  }
});

router.post("/lessons/:lessonId/materials/:materialId/retry", async (req, res) => {
  const { lessonId, materialId } = req.params;
  try {
    const state = await enqueueMaterialJob(lessonId, materialId, true);
    if (!state) return res.status(404).json({ error: "Material no encontrado en esta lección." });
    if (state === "queued") await wakeMaterialQueue(lessonId, materialId);
    return res.status(202).json({ materialId, state });
  } catch {
    return res.status(500).json({ error: "No se pudo reanudar el procesamiento.", materialId, retryable: true });
  }
});

router.get("/lessons/:lessonId/materials/:materialId/processing", async (req, res) => {
  try {
    await sendMaterialJobStatus(req.params.lessonId, req.params.materialId, res);
  } catch {
    return res.status(503).json({ error: "No se pudo consultar el avance del material." });
  }
});

// Eliminar un material
router.delete("/materials/:materialId", async (req, res) => {
  try {
    const { materialId } = req.params;
    const courseId = await getCourseIdForMaterial(materialId);
    if (!courseId) {
      return res.status(404).json({ error: "Material no encontrado" });
    }
    const unitId = await getSmaUnitIdForMaterial(courseId, materialId);
    const result = await CourseMutex.run(courseId, async () => {
      const writeRepo = getCourseWriteRepository();
      return writeRepo.deleteMaterial(courseId, materialId);
    });
    if (!result.deleted) {
      return res.status(403).json({ error: result.reason });
    }
    // No necesitamos averiguar aquí qué lección contenía el material: borrar
    // todo el caché es pequeño y garantiza que no se reutilice un paquete viejo.
    studyPackageRuntimeCache.clear();
    if (result.deleted && unitId) await invalidateSmaExamAfterUnitChange(courseId, unitId);
    res.json({ success: true });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Obtener el contenido de un fragmento por su ID
router.get("/fragments/:fragmentId", async (req, res) => {
  try {
    const { fragmentId } = req.params;
    const courseId = await getCourseIdForFragment(fragmentId);
    if (!courseId) {
      return res.status(404).json({ error: "Fragmento no encontrado" });
    }
    const courseRepo = getCourseRepository();
    const fragment = await courseRepo.getFragment(courseId, fragmentId);
    if (!fragment) {
      return res.status(404).json({ error: "Fragmento no encontrado" });
    }
    res.json(fragment);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Obtener el conocimiento acumulativo y relaciones de un curso
router.get("/courses/:courseId/knowledge", async (req, res) => {
  try {
    const { courseId } = req.params;
    const courseRepo = getCourseRepository();
    const course = await courseRepo.getCourse(courseId);
    if (!course) {
      return res.status(404).json({ error: "Curso no encontrado" });
    }
    const knowledge = await courseRepo.getCourseKnowledge(courseId);
    const relations = await courseRepo.getKnowledgeRelations(courseId);

    res.json({
      courseId,
      items: knowledge ? knowledge.items : [],
      updatedAt: knowledge?.updatedAt ?? null,
      relations: relations || []
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/lessons/:lessonId/study-package

export default router;
