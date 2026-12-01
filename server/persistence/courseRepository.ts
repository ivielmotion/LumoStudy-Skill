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
  StudyActivityOutcome,
  ReviewPackage,
  ReviewPackageDeliveryState,
  ReviewSession,
  ReviewActivityOutcome,
  ReviewScope
} from "../../src/types";

export interface ICourseRepository {
  // --- Cursos ---
  getCourses(): Promise<Course[]>;
  getCourse(id: string): Promise<Course | undefined>;

  // --- Unidades y Lecciones ---
  getUnits(courseId: string): Promise<CourseUnit[]>;
  getLessons(courseId: string, unitId: string): Promise<Lesson[]>;

  // --- Materiales y Fragmentos ---
  getMaterialsForLesson(courseId: string, lessonId: string): Promise<SourceMaterial[]>;
  getFragmentsForLesson(courseId: string, lessonId: string): Promise<SourceFragment[]>;

  // --- Conocimiento y Relaciones ---
  getCourseKnowledge(courseId: string): Promise<CourseKnowledge | undefined>;
  getKnowledgeRelations(courseId: string): Promise<KnowledgeRelation[]>;

  // --- Paquetes y Delivery de Lección ---
  getStudyPackage(courseId: string, lessonId: string): Promise<StudyPackage | undefined>;
  getStudyPackagesForCourse(courseId: string): Promise<StudyPackage[]>;
  getDeliveryState(courseId: string, lessonId: string): Promise<StudyPackageDeliveryState | undefined>;

  // --- Adiciones para Tutor y Rutas auxiliares ---
  getFragment(courseId: string, fragmentId: string): Promise<SourceFragment | undefined>;
  getStudyActivityOutcomes(courseId: string): Promise<StudyActivityOutcome[]>;
  getLesson(courseId: string, lessonId: string): Promise<Lesson | undefined>;

  // --- Dominio de Repaso (Fase 9) ---
  getReviewPackage(courseId: string, scope: ReviewScope, unitId?: string): Promise<ReviewPackage | undefined>;
  getReviewDeliveryState(courseId: string, scope: ReviewScope, unitId?: string): Promise<ReviewPackageDeliveryState | undefined>;
  getReviewSessions(courseId: string, scope: ReviewScope, unitId?: string): Promise<ReviewSession[]>;
  getReviewActivityOutcomes(courseId: string, scope?: ReviewScope, unitId?: string): Promise<ReviewActivityOutcome[]>;

  // --- Gamificación y Progreso (Fase 2) ---
  getGamificationState(profileId?: string, courseId?: string): Promise<import("../../src/types").GamificationState>;
  getGamificationEvents(profileId?: string, courseId?: string): Promise<import("../../src/types").GamificationEvent[]>;

  // --- Sistema de Repetición Espaciada (SRS por Concepto) ---
  getSRSCardStates(courseId: string, profileId?: string): Promise<import("../../src/types").SRSCardState[]>;
  getSRSCardStatesForConcepts(courseId: string, conceptIds: string[], profileId?: string): Promise<import("../../src/types").SRSCardState[]>;
  getSRSSummary(courseId: string, profileId?: string, currentDate?: Date): Promise<import("../../src/types").SRSSummary>;
}
