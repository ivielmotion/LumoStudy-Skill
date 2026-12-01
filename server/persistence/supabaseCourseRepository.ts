import { SupabaseClient } from "@supabase/supabase-js";
import { ICourseRepository } from "./courseRepository";
import {
  Course,
  CourseUnit,
  Lesson,
  SourceMaterial,
  SourceFragment,
  KnowledgeItem,
  CourseKnowledge,
  CourseKnowledgeItem,
  CourseKnowledgeEvidence,
  KnowledgeRelation,
  StudyPackage,
  StudyPackageDeliveryState,
  StudyActivityOutcome,
  ReviewPackage,
  ReviewPackageDeliveryState,
  ReviewSession,
  ReviewActivityOutcome,
  ReviewScope,
  GamificationEvent,
  GamificationState,
  DEFAULT_INITIAL_GAMIFICATION
} from "../../src/types";
import { calculateGamificationStateFromEvents } from "../study/gamificationDomain";
import {
  mapCourseRow,
  mapUnitRow,
  mapLessonRow,
  mapMaterialRow,
  mapFragmentRow,
  mapLessonKnowledgeItemRow,
  mapCourseKnowledgeItemRow,
  mapEvidenceRow,
  mapRelationRow,
  mapPackageRow,
  mapDeliveryStateRow,
  mapCourseKnowledgeUpdatedAt,
  mapReviewPackageRow,
  mapReviewDeliveryStateRow,
  mapReviewSessionRow,
  mapReviewActivityOutcomeRow
} from "./supabaseRowMappers";
import { filterCourseKnowledgeToEssential } from "../study/learningDesignScope";
import { withSupabaseReadRetry } from "./supabaseResilience";

function throwRepositoryError(
  operation: string,
  error?: { message?: string; details?: string; hint?: string; code?: string }
): never {
  const details = [error?.message, error?.details, error?.hint]
    .filter(Boolean)
    .join(" | ");
  throw new Error(
    `Supabase persistence error during ${operation}${details ? `: ${details}` : ""}`
  );
}

function countWords(text: string | undefined): number {
  return text?.trim() ? text.trim().split(/\s+/).length : 0;
}

export class SupabaseCourseRepository implements ICourseRepository {
  constructor(private client: SupabaseClient) {}

  // --- Cursos ---
  async getCourses(): Promise<Course[]> {
    const { data, error } = await this.client
      .from("courses")
      .select("*")
      .order("created_at", { ascending: false });

    if (error) throwRepositoryError("getCourses");
    return (data || []).map(mapCourseRow);
  }

  async getCourse(id: string): Promise<Course | undefined> {
    const { data, error } = await this.client
      .from("courses")
      .select("*")
      .eq("id", id)
      .maybeSingle();

    if (error) throwRepositoryError("getCourse");
    return data ? mapCourseRow(data) : undefined;
  }

  // --- Unidades y Lecciones ---
  async getUnits(courseId: string): Promise<CourseUnit[]> {
    const { data, error } = await this.client
      .from("units")
      .select("*")
      .eq("course_id", courseId)
      .order("order", { ascending: true });

    if (error) throwRepositoryError("getUnits");
    return (data || []).map(mapUnitRow);
  }

  async getLessons(courseId: string, unitId: string): Promise<Lesson[]> {
    const { data: lessonsData, error: lessonsError } = await this.client
      .from("lessons")
      .select("*")
      .eq("course_id", courseId)
      .eq("unit_id", unitId)
      .order("order", { ascending: true });

    if (lessonsError) throwRepositoryError("getLessons");

    const lessonRows = lessonsData || [];
    const lessonIds = lessonRows.map(row => row.id);
    const materialsByLesson = new Map<string, SourceMaterial[]>();

    if (lessonIds.length > 0) {
      const { data: materialsData, error: materialsError } = await this.client
        .from("source_materials")
        .select("*")
        .eq("course_id", courseId)
        .in("lesson_id", lessonIds);

      if (materialsError) throwRepositoryError("getLessons.materials");

      for (const row of materialsData || []) {
        const material = mapMaterialRow(row);
        const current = materialsByLesson.get(material.lessonId) || [];
        current.push(material);
        materialsByLesson.set(material.lessonId, current);
      }
    }

    const knowledgeByLesson = new Map<string, KnowledgeItem[]>();
    if (lessonIds.length > 0) {
      const { data: knowledgeData, error: knowledgeError } = await this.client
        .from("lesson_knowledge_items")
        .select("*")
        .eq("course_id", courseId)
        .in("lesson_id", lessonIds);

      if (knowledgeError) throwRepositoryError("getLessons.knowledgeItems");
      for (const row of knowledgeData || []) {
        const current = knowledgeByLesson.get(row.lesson_id) || [];
        current.push(mapLessonKnowledgeItemRow(row));
        knowledgeByLesson.set(row.lesson_id, current);
      }
    }

    const lessons: Lesson[] = [];
    for (const row of lessonRows) {
      const kiMapped = knowledgeByLesson.get(row.id) || [];
      const materials = (materialsByLesson.get(row.id) || []).map(material => ({
        id: material.id,
        title: material.title,
        fileName: material.fileName,
        uploadedAt: material.uploadedAt,
        wordCount: countWords(material.textContent),
        status: material.status
      }));
      lessons.push({ ...mapLessonRow(row, kiMapped), materials });
    }

    return lessons;
  }

  // --- Materiales y Fragmentos ---
  async getMaterialsForLesson(courseId: string, lessonId: string): Promise<SourceMaterial[]> {
    const { data, error } = await this.client
      .from("source_materials")
      .select("*")
      .eq("course_id", courseId)
      .eq("lesson_id", lessonId);

    if (error) throwRepositoryError("getMaterialsForLesson");
    return (data || []).map(mapMaterialRow);
  }

  async getFragmentsForLesson(courseId: string, lessonId: string): Promise<SourceFragment[]> {
    const { data: materialsData, error: matError } = await this.client
      .from("source_materials")
      .select("id")
      .eq("course_id", courseId)
      .eq("lesson_id", lessonId);

    if (matError) throwRepositoryError("getFragmentsForLesson.materials");
    const materialIds = (materialsData || []).map(m => m.id);

    if (materialIds.length === 0) return [];

    const { data, error } = await this.client
      .from("source_fragments")
      .select("*")
      .eq("lesson_id", lessonId)
      .in("material_id", materialIds)
      .order("order", { ascending: true });

    if (error) throwRepositoryError("getFragmentsForLesson");
    return (data || []).map(mapFragmentRow);
  }

  // --- Conocimiento y Relaciones ---
  async getCourseKnowledge(courseId: string): Promise<CourseKnowledge | undefined> {
    const [itemsResult, evidenceResult] = await Promise.all([
      this.client
        .from("course_knowledge_items")
        .select("*")
        .eq("course_id", courseId),
      this.client
        .from("course_knowledge_evidence")
        .select("*")
        .eq("course_id", courseId)
    ]);

    const { data: itemsData, error: itemsError } = itemsResult;
    const { data: evidenceData, error: evidenceError } = evidenceResult;
    if (itemsError) throwRepositoryError("getCourseKnowledge.items");
    if (!itemsData || itemsData.length === 0) return undefined;

    // Leer todas las evidencias en una sola consulta paralela. Hacer una
    // consulta por cada KnowledgeItem bloquea el runtime real con un N+1 remoto.
    if (evidenceError) throwRepositoryError("getCourseKnowledge.evidence");

    const evidenceByItemId = new Map<string, CourseKnowledgeEvidence[]>();
    for (const row of evidenceData || []) {
      const mapped = mapEvidenceRow(row);
      const existing = evidenceByItemId.get(row.course_knowledge_item_id) || [];
      existing.push(mapped);
      evidenceByItemId.set(row.course_knowledge_item_id, existing);
    }

    const items: CourseKnowledgeItem[] = itemsData.map(row =>
      mapCourseKnowledgeItemRow(row, evidenceByItemId.get(row.id) || [])
    );

    return {
      courseId,
      items,
      updatedAt: mapCourseKnowledgeUpdatedAt(itemsData.map(row => row.updated_at), `CourseKnowledge ${courseId}`)
    };
  }

  async getKnowledgeRelations(courseId: string): Promise<KnowledgeRelation[]> {
    const { data, error } = await this.client
      .from("knowledge_relations")
      .select("*")
      .eq("course_id", courseId);

    if (error) throwRepositoryError("getKnowledgeRelations");
    return (data || []).map(mapRelationRow);
  }

  // --- Paquetes y Delivery ---
  async getStudyPackage(courseId: string, lessonId: string): Promise<StudyPackage | undefined> {
    const { data, error } = await this.client
      .from("study_packages")
      .select("*")
      .eq("course_id", courseId)
      .eq("lesson_id", lessonId)
      .eq("is_current", true)
      .maybeSingle();

    if (error) throwRepositoryError("getStudyPackage");
    return data ? mapPackageRow(data) : undefined;
  }

  async getStudyPackagesForCourse(courseId: string): Promise<StudyPackage[]> {
    const { data, error } = await this.client
      .from("study_packages")
      .select("*")
      .eq("course_id", courseId)
      .eq("is_current", true);

    if (error) throwRepositoryError("getStudyPackagesForCourse", error);
    return (data || []).map(mapPackageRow);
  }

  async getDeliveryState(courseId: string, lessonId: string): Promise<StudyPackageDeliveryState | undefined> {
    const { data, error } = await this.client
      .from("study_package_delivery_states")
      .select("*")
      .eq("course_id", courseId)
      .eq("lesson_id", lessonId)
      .maybeSingle();

    if (error) throwRepositoryError("getDeliveryState");
    return data ? mapDeliveryStateRow(data) : undefined;
  }

  // --- Adiciones para Tutor y Rutas auxiliares ---
  async getFragment(courseId: string, fragmentId: string): Promise<SourceFragment | undefined> {
    const { data, error } = await this.client
      .from("source_fragments")
      .select("*")
      .eq("id", fragmentId)
      .maybeSingle();

    if (error) throwRepositoryError("getFragment");
    if (!data) return undefined;

    // Validar propiedad del material
    const { data: mat, error: matError } = await this.client
      .from("source_materials")
      .select("course_id")
      .eq("id", data.material_id)
      .maybeSingle();

    if (matError) throwRepositoryError("getFragment.materialCheck");
    if (!mat || mat.course_id !== courseId) {
      throw new Error(`Acceso denegado: El fragmento ${fragmentId} pertenece al curso ${mat?.course_id || 'desconocido'}, no al curso ${courseId}`);
    }

    return mapFragmentRow(data);
  }

  async getStudyActivityOutcomes(courseId: string): Promise<StudyActivityOutcome[]> {
    const { data, error } = await this.client
      .from("study_activity_outcomes")
      .select("*")
      .eq("course_id", courseId);

    if (error) throwRepositoryError("getStudyActivityOutcomes");
    const rawList = Array.isArray(data) ? data : (data ? [data] : []);
    return rawList.map(d => ({
      courseId: d.course_id,
      idempotencyKey: d.idempotency_key,
      lessonId: d.lesson_id,
      packageId: d.package_id,
      sessionId: d.session_id,
      activityId: d.activity_id,
      kind: d.kind,
      lessonKnowledgeItemIds: d.lesson_knowledge_item_ids,
      score: d.score,
      occurredAt: d.occurred_at,
      status: d.status
    }));
  }

  async getLesson(courseId: string, lessonId: string): Promise<Lesson | undefined> {
    const { data, error } = await this.client
      .from("lessons")
      .select("*")
      .eq("course_id", courseId)
      .eq("id", lessonId)
      .maybeSingle();

    if (error) throwRepositoryError("getLesson");
    if (!data) return undefined;

    const [knowledgeResult, materials] = await Promise.all([
      this.client
        .from("lesson_knowledge_items")
        .select("*")
        .eq("course_id", courseId)
        .eq("lesson_id", lessonId),
      this.getMaterialsForLesson(courseId, lessonId)
    ]);

    const { data: kiData, error: kiError } = knowledgeResult;
    if (kiError) throwRepositoryError("getLesson.knowledgeItems");
    const kiMapped = (kiData || []).map(mapLessonKnowledgeItemRow);
    const materialSummaries = materials.map(material => ({
      id: material.id,
      title: material.title,
      fileName: material.fileName,
      uploadedAt: material.uploadedAt,
      wordCount: countWords(material.textContent),
      status: material.status
    }));
    return { ...mapLessonRow(data, kiMapped), materials: materialSummaries };
  }

  // --- Dominio de Repaso (Fase 9) ---
  async getReviewPackage(courseId: string, scope: ReviewScope, unitId?: string): Promise<ReviewPackage | undefined> {
    let query = this.client
      .from("review_packages")
      .select("*")
      .eq("course_id", courseId)
      .eq("scope", scope)
      .eq("is_current", true);

    if (scope === "unit" && unitId) {
      query = query.eq("unit_id", unitId);
    }

    const { data, error } = await query.maybeSingle();
    if (error) throwRepositoryError("getReviewPackage", error);
    if (!data) return undefined;
    return mapReviewPackageRow(data);
  }

  async getReviewDeliveryState(courseId: string, scope: ReviewScope, unitId?: string): Promise<ReviewPackageDeliveryState | undefined> {
    let query = this.client
      .from("review_package_delivery_states")
      .select("*")
      .eq("course_id", courseId)
      .eq("scope", scope);

    if (scope === "unit" && unitId) {
      query = query.eq("unit_id", unitId);
    }

    const { data, error } = await query.maybeSingle();
    if (error) throwRepositoryError("getReviewDeliveryState");
    if (!data) return undefined;
    return mapReviewDeliveryStateRow(data);
  }

  async getReviewSessions(courseId: string, scope: ReviewScope, unitId?: string): Promise<ReviewSession[]> {
    let query = this.client
      .from("review_sessions")
      .select("*")
      .eq("course_id", courseId)
      .eq("scope", scope);

    if (scope === "unit" && unitId) {
      query = query.eq("unit_id", unitId);
    }

    const { data, error } = await query.order("sequence", { ascending: true });
    if (error) throwRepositoryError("getReviewSessions");
    return (data || []).map(mapReviewSessionRow);
  }

  async getReviewActivityOutcomes(courseId: string, scope?: ReviewScope, unitId?: string): Promise<ReviewActivityOutcome[]> {
    let query = this.client
      .from("review_activity_outcomes")
      .select("*")
      .eq("course_id", courseId);

    if (scope) {
      query = query.eq("scope", scope);
    }
    if (unitId) {
      query = query.eq("unit_id", unitId);
    }

    const { data, error } = await query.order("occurred_at", { ascending: true });
    if (error) throwRepositoryError("getReviewActivityOutcomes");
    return (data || []).map(mapReviewActivityOutcomeRow);
  }

  // --- Gamificación (Fase 2) ---
  async getGamificationState(
    profileId: string = "default-profile",
    courseId?: string
  ): Promise<GamificationState> {
    if (courseId) {
      return withSupabaseReadRetry(async () => {
        const events = await this.getGamificationEvents(profileId, courseId);
        return calculateGamificationStateFromEvents(events, profileId, courseId);
      }, "getCourseGamificationState");
    }

    return withSupabaseReadRetry(async () => {
      const { data, error } = await this.client
        .from("gamification_states")
        .select("*")
        .eq("profile_id", profileId)
        .maybeSingle();

      if (error) throwRepositoryError("getGamificationState", error);
      if (!data) {
        return {
          ...DEFAULT_INITIAL_GAMIFICATION,
          profileId,
          updatedAt: new Date().toISOString()
        };
      }

      return {
        profileId: data.profile_id,
        xp: data.xp || 0,
        level: data.level || 1,
        streakDays: data.streak_days || 0,
        cardsMastered: data.cards_mastered || 0,
        quizzesCompleted: data.quizzes_completed || 0,
        gamesPlayed: data.games_played || 0,
        cognitiveScores: data.cognitive_scores || { memory: 0, speed: 0, focus: 0, comprehension: 0 },
        lastActivityDate: data.last_activity_date,
        updatedAt: data.updated_at || new Date().toISOString()
      };
    }, "getGamificationState");
  }

  async getGamificationEvents(profileId: string = "default-profile", courseId?: string): Promise<GamificationEvent[]> {
    let query = this.client
      .from("gamification_events")
      .select("*")
      .eq("profile_id", profileId);

    if (courseId) {
      query = query.eq("course_id", courseId);
    }

    const { data, error } = await query.order("occurred_at", { ascending: true });
    if (error) throwRepositoryError("getGamificationEvents", error);

    return (data || []).map((d: any) => ({
      id: d.id,
      idempotencyKey: d.idempotency_key,
      outcomeKey: d.outcome_key,
      courseId: d.course_id,
      unitId: d.unit_id,
      lessonId: d.lesson_id,
      activityKind: d.activity_kind,
      xpEarned: d.xp_earned,
      cardsMasteredDelta: d.cards_mastered_delta,
      quizzesDelta: d.quizzes_delta,
      gamesDelta: d.games_delta,
      occurredAt: d.occurred_at,
      status: d.status
    }));
  }

  // --- Sistema de Repetición Espaciada (SRS por Concepto) ---
  async getSRSCardStates(courseId: string, profileId: string = "default-profile"): Promise<import("../../src/types").SRSCardState[]> {
    const course = await this.getCourse(courseId);
    if (!course) {
      throw new Error(`Curso no encontrado: ${courseId}`);
    }
    const { data, error } = await this.client
      .from("srs_card_states")
      .select("*")
      .eq("course_id", courseId)
      .eq("profile_id", profileId);

    if (error) throwRepositoryError("getSRSCardStates", error);

    return (data || []).map((row: any) => ({
      profileId: row.profile_id,
      courseId: row.course_id,
      courseKnowledgeItemId: row.course_knowledge_item_id,
      level: row.level,
      intervalDays: row.interval_days,
      goodCount: row.good_count,
      badCount: row.bad_count,
      lastScore: row.last_score,
      lastOutcomeKey: row.last_outcome_key,
      lastReviewedAt: row.last_reviewed_at,
      nextReviewAt: row.next_review_at,
      algorithmVersion: row.algorithm_version,
      createdAt: row.created_at,
      updatedAt: row.updated_at
    }));
  }

  async getSRSCardStatesForConcepts(
    courseId: string,
    conceptIds: string[],
    profileId: string = "default-profile"
  ): Promise<import("../../src/types").SRSCardState[]> {
    if (!conceptIds || conceptIds.length === 0) return [];
    const course = await this.getCourse(courseId);
    if (!course) {
      throw new Error(`Curso no encontrado: ${courseId}`);
    }
    const { data, error } = await this.client
      .from("srs_card_states")
      .select("*")
      .eq("course_id", courseId)
      .eq("profile_id", profileId)
      .in("course_knowledge_item_id", conceptIds);

    if (error) throwRepositoryError("getSRSCardStatesForConcepts", error);

    return (data || []).map((row: any) => ({
      profileId: row.profile_id,
      courseId: row.course_id,
      courseKnowledgeItemId: row.course_knowledge_item_id,
      level: row.level,
      intervalDays: row.interval_days,
      goodCount: row.good_count,
      badCount: row.bad_count,
      lastScore: row.last_score,
      lastOutcomeKey: row.last_outcome_key,
      lastReviewedAt: row.last_reviewed_at,
      nextReviewAt: row.next_review_at,
      algorithmVersion: row.algorithm_version,
      createdAt: row.created_at,
      updatedAt: row.updated_at
    }));
  }

  async getSRSSummary(
    courseId: string,
    profileId: string = "default-profile",
    currentDate: Date = new Date()
  ): Promise<import("../../src/types").SRSSummary> {
    return withSupabaseReadRetry(
      () => this.getSRSSummaryOnce(courseId, profileId, currentDate),
      "getSRSSummary"
    );
  }

  private async getSRSSummaryOnce(
    courseId: string,
    profileId: string,
    currentDate: Date
  ): Promise<import("../../src/types").SRSSummary> {
    const [states, persistedCourseKnowledge, relations, studyPackages] = await Promise.all([
      this.getSRSCardStates(courseId, profileId),
      this.getCourseKnowledge(courseId),
      this.getKnowledgeRelations(courseId),
      this.getStudyPackagesForCourse(courseId)
    ]);
    const completeCourseKnowledge: CourseKnowledge = persistedCourseKnowledge || {
      courseId,
      updatedAt: new Date().toISOString(),
      items: []
    };
    const courseKnowledge = filterCourseKnowledgeToEssential(
      completeCourseKnowledge,
      studyPackages
    );

    const { buildSRSSummary: buildSummary, reconstructCourseSRS: reconstructProjection } = await import("../study/srsDomain");
    if (states.length === 0) {
      const [studyOutcomes, reviewOutcomes] = await Promise.all([
        this.getStudyActivityOutcomes(courseId),
        this.getReviewActivityOutcomes(courseId)
      ]);
      if (studyOutcomes.length > 0 || reviewOutcomes.length > 0) {
        return reconstructProjection(
          courseId,
          profileId,
          [...studyOutcomes, ...reviewOutcomes],
          courseKnowledge,
          currentDate,
          relations
        ).summary;
      }
    }
    return buildSummary(courseId, profileId, states, courseKnowledge, currentDate);
  }
}
