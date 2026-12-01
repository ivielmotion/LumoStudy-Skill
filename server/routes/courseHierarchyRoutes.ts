import { Router } from "express";
import { annotateLessonMaterialJobs } from "./lessonMaterialHierarchy";
import { CourseMutex } from "../data/coursePersistenceLock";
import { getCourseRepository, getCourseWriteRepository, getCourseIdForUnit } from "../persistence/persistenceGateway";
import { studyPackageRuntimeCache, lessonCourseRuntimeCache, resolveCourseIdForLesson, getLessonById, invalidateSmaExamAfterUnitChange, preloadFirstReadyStudyPackage } from "./courseStudySupport";

const router = Router();

router.get("/courses", async (req, res) => {
  try {
    const courseRepo = getCourseRepository();
    const courses = await courseRepo.getCourses();
    res.json(courses);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Obtener jerarquía completa de un curso
router.get("/courses/:courseId/hierarchy", async (req, res) => {
  try {
    const { courseId } = req.params;
    const courseRepo = getCourseRepository();
    const course = await courseRepo.getCourse(courseId);
    if (!course) {
      return res.status(404).json({ error: "Curso no encontrado" });
    }
    const units = await courseRepo.getUnits(courseId);
    const unitsWithLessons = await Promise.all(units.map(async u => ({
      ...u,
      lessons: await courseRepo.getLessons(courseId, u.id)
    })));
    // The course remains readable during a temporary queue/status outage.
    try { await annotateLessonMaterialJobs(unitsWithLessons); }
    catch { console.warn("[Material] No se pudo actualizar el estado de la cola del curso."); }
    const preferredLessonId = typeof req.query.preloadLessonId === "string"
      ? req.query.preloadLessonId
      : undefined;
    await preloadFirstReadyStudyPackage(courseId, unitsWithLessons, preferredLessonId);
    res.json({
      ...course,
      units: unitsWithLessons
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Crear un nuevo curso
router.post("/courses", async (req, res) => {
  try {
    const { title, description } = req.body;
    if (!title) {
      return res.status(400).json({ error: "El título es obligatorio" });
    }
    const writeRepo = getCourseWriteRepository();
    const newCourse = await writeRepo.createCourse(title, description);
    res.status(201).json(newCourse);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Renombrar un curso
router.patch("/courses/:courseId", async (req, res) => {
  try {
    const { courseId } = req.params;
    const { title } = req.body;
    if (!title) {
      return res.status(400).json({ error: "El título es obligatorio" });
    }
    const writeRepo = getCourseWriteRepository();
    const updatedCourse = await writeRepo.renameCourse(courseId, title);
    res.json(updatedCourse);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Eliminar un curso
router.delete("/courses/:courseId", async (req, res) => {
  try {
    const { courseId } = req.params;
    await CourseMutex.run(courseId, async () => {
      const writeRepo = getCourseWriteRepository();
      await writeRepo.deleteCourse(courseId);
    });
    studyPackageRuntimeCache.clear();
    lessonCourseRuntimeCache.clear();
    res.json({ success: true, message: "Curso eliminado con éxito" });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Crear una unidad en un curso
router.post("/courses/:courseId/units", async (req, res) => {
  try {
    const { courseId } = req.params;
    const { title } = req.body;
    if (!title) {
      return res.status(400).json({ error: "El título de la unidad es obligatorio" });
    }
    const courseRepo = getCourseRepository();
    const course = await courseRepo.getCourse(courseId);
    if (!course) {
      return res.status(404).json({ error: "Curso no encontrado" });
    }
    const writeRepo = getCourseWriteRepository();
    const newUnit = await writeRepo.createUnit(courseId, title);
    res.status(201).json(newUnit);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Renombrar una unidad
router.patch("/units/:unitId", async (req, res) => {
  try {
    const { unitId } = req.params;
    const { title } = req.body;
    if (!title) {
      return res.status(400).json({ error: "El título es obligatorio" });
    }
    const courseId = await getCourseIdForUnit(unitId);
    if (!courseId) {
      return res.status(404).json({ error: "Unidad no encontrada" });
    }
    const writeRepo = getCourseWriteRepository();
    const updatedUnit = await writeRepo.renameUnit(courseId, unitId, title);
    res.json(updatedUnit);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Eliminar una unidad
router.delete("/units/:unitId", async (req, res) => {
  try {
    const { unitId } = req.params;
    const courseId = await getCourseIdForUnit(unitId);
    if (courseId) {
      await CourseMutex.run(courseId, async () => {
        const writeRepo = getCourseWriteRepository();
        await writeRepo.deleteUnit(courseId, unitId);
      });
    } else {
      return res.status(404).json({ error: "Unidad no encontrada" });
    }
    // La unidad puede contener varias lecciones; invalidar todo evita dejar
    // paquetes antiguos en memoria después de una eliminación estructural.
    studyPackageRuntimeCache.clear();
    lessonCourseRuntimeCache.clear();
    res.json({ success: true, message: "Unidad eliminada con éxito" });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Crear una lección en una unidad
router.post("/units/:unitId/lessons", async (req, res) => {
  try {
    const { unitId } = req.params;
    const { title } = req.body;
    if (!title) {
      return res.status(400).json({ error: "El título de la lección es obligatorio" });
    }
    const courseId = await getCourseIdForUnit(unitId);
    if (!courseId) {
      return res.status(404).json({ error: "Unidad no encontrada" });
    }
    const writeRepo = getCourseWriteRepository();
    const newLesson = await writeRepo.createLesson(courseId, unitId, title);
    await invalidateSmaExamAfterUnitChange(courseId, unitId);
    res.status(201).json(newLesson);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Renombrar una lección
router.patch("/lessons/:lessonId", async (req, res) => {
  try {
    const { lessonId } = req.params;
    const { title } = req.body;
    if (!title) {
      return res.status(400).json({ error: "El título es obligatorio" });
    }
    const courseId = await resolveCourseIdForLesson(lessonId);
    if (!courseId) {
      return res.status(404).json({ error: "Lección no encontrada" });
    }
    const writeRepo = getCourseWriteRepository();
    const updatedLesson = await writeRepo.renameLesson(courseId, lessonId, title);
    const renamedLesson = await getLessonById(courseId, lessonId);
    if (renamedLesson) await invalidateSmaExamAfterUnitChange(courseId, renamedLesson.unitId);
    res.json(updatedLesson);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Eliminar una lección
router.delete("/lessons/:lessonId", async (req, res) => {
  try {
    const { lessonId } = req.params;
    const courseId = await resolveCourseIdForLesson(lessonId);
    if (courseId) {
      const lessonBeforeDelete = await getLessonById(courseId, lessonId);
      await CourseMutex.run(courseId, async () => {
        const writeRepo = getCourseWriteRepository();
        await writeRepo.deleteLesson(courseId, lessonId);
      });
      if (lessonBeforeDelete) await invalidateSmaExamAfterUnitChange(courseId, lessonBeforeDelete.unitId);
    } else {
      return res.status(404).json({ error: "Lección no encontrada" });
    }
    studyPackageRuntimeCache.delete(lessonId);
    lessonCourseRuntimeCache.delete(lessonId);
    res.json({ success: true, message: "Lección eliminada con éxito" });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Subir y analizar material para una lección

export default router;
