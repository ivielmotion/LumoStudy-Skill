import { Router } from "express";
import reviewRoutes from "./reviewRoutes";
import courseHierarchyRoutes from "./courseHierarchyRoutes";
import courseMaterialRoutes from "./courseMaterialRoutes";
import lessonStudyRoutes from "./lessonStudyRoutes";
import courseProgressRoutes from "./courseProgressRoutes";

export { getLessonContextAndFingerprint } from "./courseStudySupport";

const router = Router();
router.use(reviewRoutes);
router.use(courseHierarchyRoutes);
router.use(courseMaterialRoutes);
router.use(lessonStudyRoutes);
router.use(courseProgressRoutes);

export default router;
