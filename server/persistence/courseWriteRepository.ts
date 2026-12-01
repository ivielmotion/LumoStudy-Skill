import {
  Course,
  CourseUnit,
  Lesson,
  SourceMaterial,
  SourceFragment,
  CourseKnowledge,
  KnowledgeRelation,
  StudyPackage,
  StudyPackageDeliveryState,
  StudySession,
  StudyActivityOutcome,
  KnowledgeItem,
  ReviewPackage,
  ReviewPackageDeliveryState,
  ReviewSession,
  ReviewActivityOutcome
} from "../../src/types";

export interface ICourseWriteRepository {
  // --- Cursos ---
  createCourse(title: string, description: string): Promise<Course>;
  renameCourse(id: string, title: string): Promise<Course>;
  deleteCourse(id: string): Promise<void>;

  // --- Unidades ---
  createUnit(courseId: string, title: string): Promise<CourseUnit>;
  renameUnit(courseId: string, id: string, title: string): Promise<CourseUnit>;
  deleteUnit(courseId: string, id: string): Promise<void>;

  // --- Lecciones ---
  createLesson(courseId: string, unitId: string, title: string): Promise<Lesson>;
  renameLesson(courseId: string, id: string, title: string): Promise<Lesson>;
  deleteLesson(courseId: string, id: string): Promise<void>;
  updateLesson(courseId: string, id: string, summary: string, knowledgeItems: KnowledgeItem[]): Promise<Lesson>;

  // --- Materiales y Fragmentos ---
  addSourceMaterial(
    courseId: string,
    lessonId: string,
    title: string,
    fileName: string,
    fileType: string,
    textContent: string
  ): Promise<SourceMaterial>;
  updateMaterialStatus(courseId: string, materialId: string, status: "ready" | "error", expectedStatus?: "processing"): Promise<void>;
  deleteMaterial(courseId: string, materialId: string): Promise<{ deleted: boolean; reason?: string }>;
  saveFragments(courseId: string, lessonId: string, fragments: SourceFragment[]): Promise<void>;

  // --- Conocimiento y Relaciones ---
  replaceCourseKnowledge(courseId: string, courseKnowledge: CourseKnowledge, relations: KnowledgeRelation[]): Promise<void>;
  commitLessonAndCourseKnowledge(
    courseId: string,
    lessonId: string,
    summary: string,
    lessonKnowledge: KnowledgeItem[],
    courseKnowledge: CourseKnowledge,
    relations: KnowledgeRelation[],
    materialId: string,
    materialStatus: "ready" | "error"
  ): Promise<void>;

  // --- Paquetes y Delivery de Lección ---
  saveStudyPackage(courseId: string, studyPackage: StudyPackage): Promise<void>;
  saveDeliveryState(courseId: string, state: StudyPackageDeliveryState): Promise<void>;
  saveStudySession(courseId: string, lessonId: string, session: StudySession): Promise<StudySession>;

  // --- Outcomes de Lección ---
  saveStudyActivityOutcome(courseId: string, outcome: StudyActivityOutcome): Promise<StudyActivityOutcome>;
  submitStudyActivityOutcomeAtomic(
    courseId: string,
    outcome: StudyActivityOutcome,
    gamification?: Partial<import("../../src/types").GamificationEvent>,
    profileId?: string,
    currentDate?: Date
  ): Promise<{
    savedOutcome: StudyActivityOutcome;
    srsSummary?: import("../../src/types").SRSSummary;
    gamificationState: import("../../src/types").GamificationState;
    status: "created" | "duplicate-complete" | "repaired";
  }>;

  // --- Dominio de Repaso (Fase 9) ---
  saveReviewPackage(courseId: string, reviewPackage: ReviewPackage): Promise<void>;
  saveReviewDeliveryState(courseId: string, state: ReviewPackageDeliveryState): Promise<void>;
  saveReviewSession(courseId: string, session: ReviewSession): Promise<ReviewSession>;
  saveReviewActivityOutcome(courseId: string, outcome: ReviewActivityOutcome): Promise<ReviewActivityOutcome>;
  submitReviewActivityOutcomeAtomic(
    courseId: string,
    outcome: ReviewActivityOutcome,
    gamification?: Partial<import("../../src/types").GamificationEvent>,
    profileId?: string,
    currentDate?: Date
  ): Promise<{
    savedOutcome: ReviewActivityOutcome;
    srsSummary?: import("../../src/types").SRSSummary;
    gamificationState: import("../../src/types").GamificationState;
    status: "created" | "duplicate-complete" | "repaired";
  }>;

  // --- Gamificación y Reinicio de Progreso (Fase 1 y 2) ---
  recordGamificationEvent(
    event: import("../../src/types").GamificationEvent,
    profileId?: string
  ): Promise<{ event: import("../../src/types").GamificationEvent; state: import("../../src/types").GamificationState }>;

  resetUnitProgress(
    courseId: string,
    unitId: string,
    profileId?: string
  ): Promise<{
    clearedLessonOutcomesCount: number;
    clearedUnitOutcomesCount: number;
    clearedSessionsCount: number;
    clearedGamificationEventsCount: number;
    updatedGamificationState: import("../../src/types").GamificationState;
  }>;

  // --- Sistema de Repetición Espaciada (SRS por Concepto) ---
  saveSRSCardStates(
    courseId: string,
    states: import("../../src/types").SRSCardState[],
    profileId?: string
  ): Promise<import("../../src/types").SRSCardState[]>;

  applyOutcomeToSRS(
    courseId: string,
    outcome: StudyActivityOutcome | ReviewActivityOutcome,
    profileId?: string,
    currentDate?: Date
  ): Promise<import("../../src/types").SRSSummary>;

  reconstructCourseSRS(
    courseId: string,
    profileId?: string,
    currentDate?: Date
  ): Promise<import("../../src/types").SRSSummary>;
}
