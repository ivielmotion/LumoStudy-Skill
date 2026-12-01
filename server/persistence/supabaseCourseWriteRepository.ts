import { SupabaseClient } from "@supabase/supabase-js";
import crypto from "crypto";
import { ICourseWriteRepository } from "./courseWriteRepository";
import { validateCourseKnowledgeReferences } from "./courseKnowledgeReferences";
import { SupabaseCourseRepository } from "./supabaseCourseRepository";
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
import {
  calculateNextSRSState,
  mapOutcomeToCourseKnowledgeItemIds,
  reconstructCourseSRS as reconstructSRSProjection
} from "../study/srsDomain";
import {
  mapStudySessionRow,
  mapReviewSessionRow,
  mapReviewActivityOutcomeRow
} from "./supabaseRowMappers";

// --- TRADUCTOR DE ERRORES SEGUROS ---
function handleSupabaseError(error: any, opName: string): never {
  const details = [error?.message, error?.details, error?.hint]
    .filter(Boolean)
    .join(" | ");
  throw new Error(`Supabase persistence error during ${opName}${details ? `: ${details}` : ""}`);
}

export class SupabaseCourseWriteRepository implements ICourseWriteRepository {
  constructor(private client: SupabaseClient) {}

  // --- VALIDACIONES DE PERTENENCIA ANTES DE ESCRIBIR ---
  private async validateCourseExists(courseId: string): Promise<void> {
    const { data, error } = await this.client
      .from("courses")
      .select("id")
      .eq("id", courseId)
      .maybeSingle();

    if (error) handleSupabaseError(error, "validateCourseExists");
    if (!data) {
      throw new Error(`Acceso denegado: El curso ${courseId} no existe.`);
    }
  }

  private async validateUnitBelongsToCourse(courseId: string, unitId: string): Promise<void> {
    const { data, error } = await this.client
      .from("units")
      .select("course_id")
      .eq("id", unitId)
      .eq("course_id", courseId)
      .maybeSingle();

    if (error) handleSupabaseError(error, "validateUnitBelongsToCourse");
    if (!data || data.course_id !== courseId) {
      throw new Error(`Acceso denegado: La unidad ${unitId} no pertenece al curso ${courseId}`);
    }
  }

  private async validateLessonBelongsToCourse(courseId: string, lessonId: string): Promise<void> {
    const { data, error } = await this.client
      .from("lessons")
      .select("course_id")
      .eq("id", lessonId)
      .eq("course_id", courseId)
      .maybeSingle();

    if (error) handleSupabaseError(error, "validateLessonBelongsToCourse");
    if (!data || data.course_id !== courseId) {
      throw new Error(`Acceso denegado: La lección ${lessonId} no pertenece al curso ${courseId}`);
    }
  }

  private async validateMaterialBelongsToLesson(courseId: string, lessonId: string, materialId: string): Promise<void> {
    const { data, error } = await this.client
      .from("source_materials")
      .select("course_id, lesson_id")
      .eq("id", materialId)
      .eq("course_id", courseId)
      .eq("lesson_id", lessonId)
      .maybeSingle();

    if (error) handleSupabaseError(error, "validateMaterialBelongsToLesson");
    if (!data || data.course_id !== courseId || data.lesson_id !== lessonId) {
      throw new Error(`Acceso denegado: El material ${materialId} no pertenece a la lección ${lessonId} o al curso ${courseId}`);
    }
  }

  private async validatePackageBelongsToLesson(courseId: string, lessonId: string, packageId: string): Promise<void> {
    const { data, error } = await this.client
      .from("study_packages")
      .select("course_id, lesson_id")
      .eq("id", packageId)
      .eq("course_id", courseId)
      .eq("lesson_id", lessonId)
      .maybeSingle();

    if (error) handleSupabaseError(error, "validatePackageBelongsToLesson");
    if (!data || data.course_id !== courseId || data.lesson_id !== lessonId) {
      throw new Error(`Acceso denegado: El paquete ${packageId} no pertenece a la lección ${lessonId} del curso ${courseId}`);
    }
  }

  // --- Cursos ---
  async createCourse(title: string, description: string): Promise<Course> {
    const id = `course-${crypto.randomUUID()}`;
    const { data, error } = await this.client
      .from("courses")
      .insert({ id, title, description })
      .select("*")
      .single();

    if (error) handleSupabaseError(error, "createCourse");
    return {
      id: data.id,
      title: data.title,
      description: data.description || "",
      createdAt: data.created_at
    };
  }

  async renameCourse(id: string, title: string): Promise<Course> {
    await this.validateCourseExists(id);
    const { data, error } = await this.client
      .from("courses")
      .update({ title })
      .eq("id", id)
      .select("*")
      .single();

    if (error) handleSupabaseError(error, "renameCourse");
    return {
      id: data.id,
      title: data.title,
      description: data.description || "",
      createdAt: data.created_at
    };
  }

  async deleteCourse(id: string): Promise<void> {
    const { error } = await this.client.rpc("delete_course_rpc", { p_course_id: id });
    if (error) {
      if (error.code === "P0001" && /curso .* no encontrado/i.test(String(error.message || ""))) {
        throw new Error("Supabase persistence error during deleteCourse");
      }
      handleSupabaseError(error, "deleteCourse");
    }
  }

  // --- Unidades ---
  async createUnit(courseId: string, title: string): Promise<CourseUnit> {
    await this.validateCourseExists(courseId);

    const { data: maxOrderData, error: orderError } = await this.client
      .from("units")
      .select("order")
      .eq("course_id", courseId)
      .order("order", { ascending: false })
      .limit(1);

    if (orderError) handleSupabaseError(orderError, "createUnitMaxOrder");
    const nextOrder = maxOrderData && maxOrderData.length > 0 ? (maxOrderData[0].order || 0) + 1 : 1;

    const id = `unit-${crypto.randomUUID()}`;
    const { data, error } = await this.client
      .from("units")
      .insert({ id, course_id: courseId, title, order: nextOrder })
      .select("*")
      .single();

    if (error) handleSupabaseError(error, "createUnit");
    return {
      id: data.id,
      courseId: data.course_id,
      title: data.title,
      order: data.order
    };
  }

  async renameUnit(courseId: string, id: string, title: string): Promise<CourseUnit> {
    await this.validateUnitBelongsToCourse(courseId, id);
    const { data, error } = await this.client
      .from("units")
      .update({ title })
      .eq("course_id", courseId)
      .eq("id", id)
      .select("*")
      .single();

    if (error) handleSupabaseError(error, "renameUnit");
    return {
      id: data.id,
      courseId: data.course_id,
      title: data.title,
      order: data.order
    };
  }

  async deleteUnit(courseId: string, id: string): Promise<void> {
    await this.validateUnitBelongsToCourse(courseId, id);
    const { error } = await this.client.rpc("delete_unit_rpc", {
      p_course_id: courseId,
      p_unit_id: id
    });

    if (error) handleSupabaseError(error, "deleteUnit");
  }

  // --- Lecciones ---
  async createLesson(courseId: string, unitId: string, title: string): Promise<Lesson> {
    await this.validateUnitBelongsToCourse(courseId, unitId);

    const { data: maxOrderData, error: orderError } = await this.client
      .from("lessons")
      .select("order")
      .eq("unit_id", unitId)
      .order("order", { ascending: false })
      .limit(1);

    if (orderError) handleSupabaseError(orderError, "createLessonMaxOrder");
    const nextOrder = maxOrderData && maxOrderData.length > 0 ? (maxOrderData[0].order || 0) + 1 : 1;

    const id = `lesson-${crypto.randomUUID()}`;
    const { data, error } = await this.client
      .from("lessons")
      .insert({ id, course_id: courseId, unit_id: unitId, title, order: nextOrder })
      .select("*")
      .single();

    if (error) handleSupabaseError(error, "createLesson");
    return {
      id: data.id,
      unitId: data.unit_id,
      title: data.title,
      order: data.order,
      summary: data.summary || "",
      knowledgeItems: []
    };
  }

  async renameLesson(courseId: string, id: string, title: string): Promise<Lesson> {
    await this.validateLessonBelongsToCourse(courseId, id);
    const { data, error } = await this.client
      .from("lessons")
      .update({ title })
      .eq("course_id", courseId)
      .eq("id", id)
      .select("*")
      .single();

    if (error) handleSupabaseError(error, "renameLesson");
    return {
      id: data.id,
      unitId: data.unit_id,
      title: data.title,
      order: data.order,
      summary: data.summary || "",
      knowledgeItems: []
    };
  }

  async deleteLesson(courseId: string, id: string): Promise<void> {
    await this.validateLessonBelongsToCourse(courseId, id);
    const { error } = await this.client.rpc("delete_lesson_rpc", {
      p_course_id: courseId,
      p_lesson_id: id
    });

    if (error) handleSupabaseError(error, "deleteLesson");
  }

  async updateLesson(
    courseId: string,
    id: string,
    summary: string,
    knowledgeItems: KnowledgeItem[]
  ): Promise<Lesson> {
    await this.validateLessonBelongsToCourse(courseId, id);

    const { error } = await this.client.rpc("update_lesson_rpc", {
      p_course_id: courseId,
      p_lesson_id: id,
      p_summary: summary,
      p_knowledge_items: knowledgeItems
    });

    if (error) handleSupabaseError(error, "updateLesson");

    const { data: lessonData, error: readError } = await this.client
      .from("lessons")
      .select("*")
      .eq("course_id", courseId)
      .eq("id", id)
      .single();

    if (readError) handleSupabaseError(readError, "updateLessonRead");

    return {
      id: lessonData.id,
      unitId: lessonData.unit_id,
      title: lessonData.title,
      order: lessonData.order,
      summary: lessonData.summary || "",
      knowledgeItems
    };
  }

  // --- Materiales y Fragmentos ---
  async addSourceMaterial(
    courseId: string,
    lessonId: string,
    title: string,
    fileName: string,
    fileType: string,
    textContent: string
  ): Promise<SourceMaterial> {
    await this.validateLessonBelongsToCourse(courseId, lessonId);

    const { data: existing, error: checkError } = await this.client
      .from("source_materials")
      .select("id")
      .eq("course_id", courseId)
      .eq("lesson_id", lessonId)
      .eq("title", title)
      .maybeSingle();

    if (checkError) handleSupabaseError(checkError, "addSourceMaterialCheckDuplicate");
    if (existing) {
      throw new Error(`Acceso denegado: El material con título "${title}" ya existe en esta lección.`);
    }

    const id = `mat-${crypto.randomUUID()}`;
    const { data, error } = await this.client
      .from("source_materials")
      .insert({
        id,
        course_id: courseId,
        lesson_id: lessonId,
        title,
        file_name: fileName,
        file_type: fileType,
        text_content: textContent,
        status: "processing"
      })
      .select("*")
      .single();

    if (error) handleSupabaseError(error, "addSourceMaterial");
    return {
      id: data.id,
      lessonId: data.lesson_id,
      title: data.title,
      fileName: data.file_name,
      fileType: data.file_type,
      textContent: data.text_content,
      uploadedAt: data.uploaded_at,
      status: data.status,
      contentHash: data.content_hash
    };
  }

  async updateMaterialStatus(courseId: string, materialId: string, status: "ready" | "error", expectedStatus?: "processing"): Promise<void> {
    const { data: mat, error: matError } = await this.client
      .from("source_materials")
      .select("lesson_id")
      .eq("course_id", courseId)
      .eq("id", materialId)
      .maybeSingle();

    if (matError) handleSupabaseError(matError, "updateMaterialStatusCheck");
    if (!mat) {
      throw new Error(`Acceso denegado: El material ${materialId} no pertenece al curso ${courseId}`);
    }

    const update = this.client.from("source_materials").update({ status })
      .eq("course_id", courseId).eq("id", materialId);
    const { error } = await (expectedStatus ? update.eq("status", expectedStatus) : update);
    if (error) handleSupabaseError(error, "updateMaterialStatus");
  }

  async deleteMaterial(courseId: string, materialId: string): Promise<{ deleted: boolean; reason?: string }> {
    const { data: mat, error: matError } = await this.client
      .from("source_materials")
      .select("status")
      .eq("course_id", courseId)
      .eq("id", materialId)
      .maybeSingle();

    if (matError) handleSupabaseError(matError, "deleteMaterialCheck");
    if (!mat) return { deleted: false, reason: "Material no encontrado" };
    if (mat.status !== "error") {
      return { deleted: false, reason: "Solo se pueden eliminar materiales en estado error" };
    }

    const { error } = await this.client
      .from("source_materials")
      .delete()
      .eq("course_id", courseId)
      .eq("id", materialId);

    if (error) handleSupabaseError(error, "deleteMaterial");
    return { deleted: true };
  }

  async saveFragments(courseId: string, lessonId: string, fragments: SourceFragment[]): Promise<void> {
    await this.validateLessonBelongsToCourse(courseId, lessonId);

    if (fragments.some(f => f.lessonId !== lessonId)) {
      throw new Error("Acceso denegado: Fragmentos asignados a otra lección.");
    }

    for (const f of fragments) {
      await this.validateMaterialBelongsToLesson(courseId, lessonId, f.materialId);
    }

    const materialIds = Array.from(new Set(fragments.map(f => f.materialId)));
    if (materialIds.length > 0) {
      const { error: deleteError } = await this.client
        .from("source_fragments")
        .delete()
        .eq("lesson_id", lessonId)
        .in("material_id", materialIds);

      if (deleteError) handleSupabaseError(deleteError, "saveFragmentsDelete");
    }

    const inserts = fragments.map(f => ({
      id: f.id,
      lesson_id: lessonId,
      material_id: f.materialId,
      text: f.text,
      order: f.order
    }));

    if (inserts.length > 0) {
      const { error: insertError } = await this.client
        .from("source_fragments")
        .insert(inserts);

      if (insertError) handleSupabaseError(insertError, "saveFragmentsInsert");
    }
  }

  // --- Conocimiento y Relaciones (Atómicas vía RPC) ---
  async replaceCourseKnowledge(
    courseId: string,
    courseKnowledge: CourseKnowledge,
    relations: KnowledgeRelation[]
  ): Promise<void> {
    if (courseKnowledge.courseId !== courseId) {
      throw new Error(`Acceso denegado: El conocimiento pertenece al curso ${courseKnowledge.courseId}`);
    }
    if (courseKnowledge.items.some(ki => ki.courseId !== courseId)) {
      throw new Error("Acceso denegado: Concepto curricular pertenece a otro curso.");
    }

    // Validar evidencias y relaciones
    await this.validateCourseExists(courseId);
    await validateCourseKnowledgeReferences(this.client, courseKnowledge, relations);

    const { error } = await this.client.rpc("replace_course_knowledge_rpc", {
      p_course_id: courseId,
      p_course_knowledge: courseKnowledge.items,
      p_relations: relations
    });

    if (error) handleSupabaseError(error, "replaceCourseKnowledge");
  }

  async commitLessonAndCourseKnowledge(
    courseId: string,
    lessonId: string,
    summary: string,
    lessonKnowledge: KnowledgeItem[],
    courseKnowledge: CourseKnowledge,
    relations: KnowledgeRelation[],
    materialId: string,
    materialStatus: "ready" | "error"
  ): Promise<void> {
    await this.validateLessonBelongsToCourse(courseId, lessonId);
    await this.validateMaterialBelongsToLesson(courseId, lessonId, materialId);
    if (courseKnowledge.courseId !== courseId) {
      throw new Error("Acceso denegado: El conocimiento acumulado no coincide con el curso.");
    }
    if (courseKnowledge.items.some(item => item.courseId !== courseId)) {
      throw new Error("Acceso denegado: Concepto curricular pertenece a otro curso.");
    }

    // Validar evidencias y relaciones (permitiendo elementos nuevos pendientes de insertarse en lessonKnowledge)
    await validateCourseKnowledgeReferences(this.client, courseKnowledge, relations, { lessonId, items: lessonKnowledge });

    const { error } = await this.client.rpc("commit_lesson_and_course_knowledge_rpc", {
      p_course_id: courseId,
      p_lesson_id: lessonId,
      p_summary: summary,
      p_lesson_knowledge: lessonKnowledge,
      p_course_knowledge: courseKnowledge.items,
      p_relations: relations,
      p_material_id: materialId,
      p_material_status: materialStatus
    });

    if (error) handleSupabaseError(error, "commitLessonAndCourseKnowledge");
  }

  // --- Paquetes y Delivery ---
  async saveStudyPackage(courseId: string, studyPackage: StudyPackage): Promise<void> {
    if (studyPackage.courseId !== courseId) {
      throw new Error("Acceso denegado: Paquete pertenece a otro curso.");
    }
    await this.validateLessonBelongsToCourse(courseId, studyPackage.lessonId);

    // Llamada a la RPC atómica que calcula la versión, desactiva el paquete anterior e inserta
    const { error } = await this.client.rpc("save_study_package_rpc", {
      p_course_id: courseId,
      p_lesson_id: studyPackage.lessonId,
      p_package_id: studyPackage.id,
      p_generator_version: studyPackage.generatorVersion,
      p_provider: studyPackage.provider,
      p_model: studyPackage.model,
      p_source_knowledge_fingerprint: studyPackage.sourceKnowledgeFingerprint,
      p_status: studyPackage.status,
      p_guide_entries: studyPackage.guideEntries,
      p_activities: studyPackage.activities,
      p_coverage: studyPackage.coverage,
      p_error_message: studyPackage.errorMessage || null,
      p_generated_at: studyPackage.generatedAt
    });

    if (error) handleSupabaseError(error, "saveStudyPackage");
  }

  async saveDeliveryState(courseId: string, state: StudyPackageDeliveryState): Promise<void> {
    await Promise.all([
      this.validateLessonBelongsToCourse(courseId, state.lessonId),
      this.validatePackageBelongsToLesson(courseId, state.lessonId, state.packageId)
    ]);

    const { error } = await this.client
      .from("study_package_delivery_states")
      .upsert({
        course_id: courseId,
        lesson_id: state.lessonId,
        package_id: state.packageId,
        sequence: state.sequence,
        delivered_activity_ids: state.deliveredActivityIds,
        activity_exposure_count: state.activityExposureCount,
        knowledge_exposure_count: state.knowledgeExposureCount,
        last_session_at: state.lastSessionAt || null,
        updated_at: new Date().toISOString()
      });

    if (error) handleSupabaseError(error, "saveDeliveryState");
  }

  async saveStudySession(courseId: string, lessonId: string, session: StudySession): Promise<StudySession> {
    await Promise.all([
      this.validateLessonBelongsToCourse(courseId, lessonId),
      this.validatePackageBelongsToLesson(courseId, lessonId, session.packageId)
    ]);

    const payload = {
      id: session.id,
      course_id: courseId,
      lesson_id: lessonId,
      package_id: session.packageId,
      sequence: session.sequence,
      activity_ids: session.activityIds,
      selected_knowledge_item_ids: session.selectedKnowledgeItemIds,
      uncovered_knowledge_item_ids: session.uncoveredKnowledgeItemIds,
      created_at: session.createdAt
    };

    const { data, error } = await this.client
      .from("study_sessions")
      .insert(payload)
      .select("*")
      .single();

    if (error) {
      if (error.code === "23505") {
        const { data: existing, error: fetchError } = await this.client
          .from("study_sessions")
          .select("*")
          .eq("course_id", courseId)
          .eq("package_id", session.packageId)
          .eq("id", session.id)
          .maybeSingle();

        if (fetchError) handleSupabaseError(fetchError, "saveStudySessionIdempotencyFetch");
        if (existing) {
          const samePayload =
            existing.lesson_id === lessonId &&
            existing.sequence === session.sequence &&
            JSON.stringify(existing.activity_ids) === JSON.stringify(session.activityIds) &&
            JSON.stringify(existing.selected_knowledge_item_ids) === JSON.stringify(session.selectedKnowledgeItemIds) &&
            JSON.stringify(existing.uncovered_knowledge_item_ids) === JSON.stringify(session.uncoveredKnowledgeItemIds) &&
            existing.created_at === session.createdAt;

          if (!samePayload) {
            throw new Error("Conflicto de idempotencia: La sesión ya existe con un payload diferente.");
          }
          return mapStudySessionRow(existing);
        }
      }
      handleSupabaseError(error, "saveStudySession");
    }

    return mapStudySessionRow(data);
  }

  async submitStudyActivityOutcomeAtomic(
    courseId: string,
    outcome: StudyActivityOutcome,
    gamification?: Partial<import("../../src/types").GamificationEvent>,
    profileId: string = "default-profile",
    currentDate: Date = new Date()
  ): Promise<{
    savedOutcome: StudyActivityOutcome;
    srsSummary?: import("../../src/types").SRSSummary;
    gamificationState: import("../../src/types").GamificationState;
    status: "created" | "duplicate-complete" | "repaired";
  }> {
    if (outcome.courseId !== courseId) {
      throw new Error(`Acceso denegado: El resultado pertenece a ${outcome.courseId}, no al curso ${courseId}`);
    }
    await this.validateLessonBelongsToCourse(courseId, outcome.lessonId);

    const repo = new SupabaseCourseRepository(this.client);

    const xpGained = gamification?.xpEarned ?? Math.round(outcome.score * 20);
    const cardsDelta = gamification?.cardsMasteredDelta ?? (outcome.kind === "flashcard" && outcome.score >= 0.8 ? 1 : 0);
    const quizDelta = gamification?.quizzesDelta ?? (outcome.kind === "quiz" ? 1 : 0);
    const gamesDelta = gamification?.gamesDelta ?? ((outcome.kind === "match" || outcome.kind === "speed" || outcome.kind === "cloze") ? 1 : 0);

    const gamificationPayload = {
      id: gamification?.id || `game-ev-${Date.now()}-${Math.random().toString(36).substr(2, 8)}`,
      idempotencyKey: gamification?.idempotencyKey || `game-${outcome.idempotencyKey}`,
      outcomeKey: outcome.idempotencyKey,
      courseId,
      unitId: gamification?.unitId,
      lessonId: outcome.lessonId,
      activityKind: outcome.kind,
      xpEarned: xpGained,
      cardsMasteredDelta: cardsDelta,
      quizzesDelta: quizDelta,
      gamesDelta: gamesDelta,
      occurredAt: outcome.occurredAt,
      status: outcome.status
    };

    const { data: rpcRes, error: rpcError } = await this.client.rpc(
      "submit_study_activity_outcome_atomic_rpc",
      {
        p_outcome: outcome,
        p_gamification: gamificationPayload,
        // La RPC calcula el SRS dentro de la misma transacción. El parámetro
        // se conserva vacío por compatibilidad con la firma ya publicada.
        p_srs_states: [],
        p_profile_id: profileId
      }
    );

    if (rpcError) {
      if (rpcError.message && rpcError.message.includes("Conflicto de idempotencia")) {
        throw new Error(rpcError.message);
      }
      handleSupabaseError(rpcError, "submitStudyActivityOutcomeAtomic.rpc");
    }

    if (!rpcRes) {
      throw new Error("La RPC de outcome atómico no devolvió respuesta.");
    }

    // La RPC ya confirmó la escritura atómica. La lectura del resumen es una
    // hidratación posterior y nunca debe transformar un guardado confirmado
    // en un error para el usuario si Supabase falla temporalmente.
    let srsSummary: import("../../src/types").SRSSummary | undefined;
    try {
      srsSummary = await repo.getSRSSummary(courseId, profileId, currentDate);
    } catch (summaryError) {
      console.error("Outcome de estudio guardado; no se pudo hidratar el resumen SRS:", summaryError);
    }

    let courseGamificationState: import("../../src/types").GamificationState;
    try {
      courseGamificationState = await repo.getGamificationState(profileId, courseId);
    } catch (gamificationError) {
      // La escritura atómica ya fue confirmada. Si la lectura posterior falla,
      // devolvemos el estado que la RPC confirmó para no convertir un éxito en
      // un falso error de guardado.
      if (!rpcRes.gamificationState) throw gamificationError;
      console.error("Outcome de estudio guardado; no se pudo hidratar la gamificación del curso:", gamificationError);
      courseGamificationState = rpcRes.gamificationState as import("../../src/types").GamificationState;
    }

    return {
      savedOutcome: rpcRes.savedOutcome,
      srsSummary,
      gamificationState: courseGamificationState,
      status: rpcRes.status || "created"
    };
  }

  async saveStudyActivityOutcome(courseId: string, outcome: StudyActivityOutcome): Promise<StudyActivityOutcome> {
    const res = await this.submitStudyActivityOutcomeAtomic(courseId, outcome);
    return res.savedOutcome;
  }

  // --- Dominio de Repaso (Fase 9) ---
  async saveReviewPackage(courseId: string, reviewPackage: ReviewPackage): Promise<void> {
    if (reviewPackage.courseId !== courseId) {
      throw new Error(`Acceso denegado: El paquete de repaso pertenece a ${reviewPackage.courseId}, no al curso ${courseId}`);
    }
    if (reviewPackage.scope === "unit" && reviewPackage.unitId) {
      await this.validateUnitBelongsToCourse(courseId, reviewPackage.unitId);
    }

    const { data: existingById, error: existingByIdError } = await this.client
      .from("review_packages")
      .select("id, version")
      .eq("id", reviewPackage.id)
      .maybeSingle();

    if (existingByIdError) {
      handleSupabaseError(existingByIdError, "saveReviewPackage.findExisting");
    }

    const packageRow = {
      id: reviewPackage.id,
      course_id: courseId,
      scope: reviewPackage.scope,
      unit_id: reviewPackage.unitId || null,
      generator_version: reviewPackage.generatorVersion,
      provider: reviewPackage.provider,
      model: reviewPackage.model,
      source_knowledge_fingerprint: reviewPackage.sourceKnowledgeFingerprint,
      status: reviewPackage.status,
      generated_at: reviewPackage.generatedAt,
      updated_at: reviewPackage.updatedAt,
      error_message: reviewPackage.errorMessage || null,
      included_lesson_ids: reviewPackage.includedLessonIds,
      activities: reviewPackage.activities,
      coverage: reviewPackage.coverage,
      is_current: reviewPackage.isCurrent ?? true,
      version: existingById?.version ?? reviewPackage.version ?? 1
    };

    // Un paquete ya existente se actualiza en el mismo registro. Esto ocurre,
    // por ejemplo, cuando una revisión preparada pasa a estado obsoleto.
    if (existingById) {
      const { error } = await this.client
        .from("review_packages")
        .update(packageRow)
        .eq("id", reviewPackage.id)
        .eq("course_id", courseId);

      if (error) handleSupabaseError(error, "saveReviewPackage.updateExisting");
      reviewPackage.version = existingById.version;
      return;
    }

    // Una nueva generación siempre recibe la siguiente versión de esa unidad.
    // Así se conserva el historial sin chocar con la restricción de unicidad.
    let latestQuery = this.client
      .from("review_packages")
      .select("version")
      .eq("course_id", courseId)
      .eq("scope", reviewPackage.scope)
      .order("version", { ascending: false })
      .limit(1);

    if (reviewPackage.scope === "unit" && reviewPackage.unitId) {
      latestQuery = latestQuery.eq("unit_id", reviewPackage.unitId);
    }

    const { data: latestPackage, error: latestError } = await latestQuery.maybeSingle();
    if (latestError) handleSupabaseError(latestError, "saveReviewPackage.findLatestVersion");

    const nextVersion = Math.max(
      reviewPackage.version ?? 1,
      (latestPackage?.version ?? 0) + 1
    );
    packageRow.version = nextVersion;
    reviewPackage.version = nextVersion;

    // Desactivar paquete anterior vigente si corresponde
    let updateQuery = this.client
      .from("review_packages")
      .update({ is_current: false })
      .eq("course_id", courseId)
      .eq("scope", reviewPackage.scope);

    if (reviewPackage.scope === "unit" && reviewPackage.unitId) {
      updateQuery = updateQuery.eq("unit_id", reviewPackage.unitId);
    }

    const { error: deactError } = await updateQuery;
    if (deactError) handleSupabaseError(deactError, "saveReviewPackage.deactivateOld");

    const { error } = await this.client
      .from("review_packages")
      .insert(packageRow);

    if (error) handleSupabaseError(error, "saveReviewPackage");
  }

  async saveReviewDeliveryState(courseId: string, state: ReviewPackageDeliveryState): Promise<void> {
    if (state.courseId !== courseId) {
      throw new Error(`Acceso denegado: El delivery pertenece a ${state.courseId}, no al curso ${courseId}`);
    }
    if (state.scope === "unit" && state.unitId) {
      await this.validateUnitBelongsToCourse(courseId, state.unitId);
    }

    const { error } = await this.client
      .from("review_package_delivery_states")
      .upsert({
        course_id: courseId,
        scope: state.scope,
        unit_id: state.unitId || null,
        package_id: state.packageId,
        sequence: state.sequence,
        delivered_activity_ids: state.deliveredActivityIds,
        activity_exposure_count: state.activityExposureCount,
        knowledge_exposure_count: state.knowledgeExposureCount,
        last_session_at: state.lastSessionAt || null,
        updated_at: state.updatedAt
      }, { onConflict: "course_id,package_id" });

    if (error) handleSupabaseError(error, "saveReviewDeliveryState");
  }

  async saveReviewSession(courseId: string, session: ReviewSession): Promise<ReviewSession> {
    if (session.courseId !== courseId) {
      throw new Error(`Acceso denegado: La sesión de repaso pertenece a ${session.courseId}, no al curso ${courseId}`);
    }
    if (session.scope === "unit" && session.unitId) {
      await this.validateUnitBelongsToCourse(courseId, session.unitId);
    }

    const { data, error } = await this.client
      .from("review_sessions")
      .upsert({
        id: session.id,
        course_id: courseId,
        scope: session.scope,
        unit_id: session.unitId || null,
        package_id: session.packageId,
        sequence: session.sequence,
        activity_ids: session.activityIds,
        selected_course_knowledge_item_ids: session.selectedCourseKnowledgeItemIds,
        uncovered_course_knowledge_item_ids: session.uncoveredCourseKnowledgeItemIds,
        created_at: session.createdAt
      }, { onConflict: "course_id,package_id,sequence" })
      .select("*")
      .single();

    if (error) handleSupabaseError(error, "saveReviewSession");
    return mapReviewSessionRow(data);
  }

  async submitReviewActivityOutcomeAtomic(
    courseId: string,
    outcome: ReviewActivityOutcome,
    gamification?: Partial<import("../../src/types").GamificationEvent>,
    profileId: string = "default-profile",
    currentDate: Date = new Date()
  ): Promise<{
    savedOutcome: ReviewActivityOutcome;
    srsSummary?: import("../../src/types").SRSSummary;
    gamificationState: import("../../src/types").GamificationState;
    status: "created" | "duplicate-complete" | "repaired";
  }> {
    if (outcome.courseId !== courseId) {
      throw new Error(`Acceso denegado: El resultado de repaso pertenece a ${outcome.courseId}, no al curso ${courseId}`);
    }
    if (outcome.scope === "unit" && outcome.unitId) {
      await this.validateUnitBelongsToCourse(courseId, outcome.unitId);
    }

    const repo = new SupabaseCourseRepository(this.client);

    const xpGained = gamification?.xpEarned ?? Math.round(outcome.score * 20);
    const cardsDelta = gamification?.cardsMasteredDelta ?? (outcome.kind === "flashcard" && outcome.score >= 0.8 ? 1 : 0);
    const quizDelta = gamification?.quizzesDelta ?? (outcome.kind === "quiz" ? 1 : 0);
    const gamesDelta = gamification?.gamesDelta ?? ((outcome.kind === "match" || outcome.kind === "speed" || outcome.kind === "cloze") ? 1 : 0);

    const gamificationPayload = {
      id: gamification?.id || `game-ev-${Date.now()}-${Math.random().toString(36).substr(2, 8)}`,
      idempotencyKey: gamification?.idempotencyKey || `game-${outcome.idempotencyKey}`,
      outcomeKey: outcome.idempotencyKey,
      courseId,
      unitId: outcome.unitId,
      lessonId: undefined,
      activityKind: outcome.kind,
      xpEarned: xpGained,
      cardsMasteredDelta: cardsDelta,
      quizzesDelta: quizDelta,
      gamesDelta: gamesDelta,
      occurredAt: outcome.occurredAt,
      status: outcome.status
    };

    const { data: rpcRes, error: rpcError } = await this.client.rpc(
      "submit_review_activity_outcome_atomic_rpc",
      {
        p_outcome: outcome,
        p_gamification: gamificationPayload,
        // La RPC calcula el SRS dentro de la misma transacción. El parámetro
        // se conserva vacío por compatibilidad con la firma ya publicada.
        p_srs_states: [],
        p_profile_id: profileId
      }
    );

    if (rpcError) {
      if (rpcError.message && rpcError.message.includes("Conflicto de idempotencia")) {
        throw new Error(rpcError.message);
      }
      handleSupabaseError(rpcError, "submitReviewActivityOutcomeAtomic.rpc");
    }

    if (!rpcRes) {
      throw new Error("La RPC de outcome de repaso atómico no devolvió respuesta.");
    }

    let srsSummary: import("../../src/types").SRSSummary | undefined;
    try {
      srsSummary = await repo.getSRSSummary(courseId, profileId, currentDate);
    } catch (summaryError) {
      console.error("Outcome de repaso guardado; no se pudo hidratar el resumen SRS:", summaryError);
    }

    const courseGamificationState = await repo.getGamificationState(profileId, courseId);

    return {
      savedOutcome: mapReviewActivityOutcomeRow(rpcRes.savedOutcome),
      srsSummary,
      gamificationState: courseGamificationState,
      status: rpcRes.status || "created"
    };
  }

  async saveReviewActivityOutcome(courseId: string, outcome: ReviewActivityOutcome): Promise<ReviewActivityOutcome> {
    const res = await this.submitReviewActivityOutcomeAtomic(courseId, outcome);
    return res.savedOutcome;
  }

  // --- Gamificación y Reinicio de Progreso (Fase 1 y 2) ---
  async recordGamificationEvent(
    event: import("../../src/types").GamificationEvent,
    profileId: string = "default-profile"
  ): Promise<{ event: import("../../src/types").GamificationEvent; state: import("../../src/types").GamificationState }> {
    const eventId = event.id || `game-ev-${Date.now()}-${crypto.randomBytes(4).toString("hex")}`;
    const { data, error } = await this.client.rpc("record_gamification_event_rpc", {
      p_profile_id: profileId,
      p_event_id: eventId,
      p_idempotency_key: event.idempotencyKey,
      p_outcome_key: event.outcomeKey,
      p_course_id: event.courseId,
      p_unit_id: event.unitId || null,
      p_lesson_id: event.lessonId || null,
      p_activity_kind: event.activityKind,
      p_xp_earned: event.xpEarned || 0,
      p_cards_mastered_delta: event.cardsMasteredDelta || 0,
      p_quizzes_delta: event.quizzesDelta || 0,
      p_games_delta: event.gamesDelta || 0,
      p_occurred_at: event.occurredAt || new Date().toISOString(),
      p_status: event.status || "completed"
    });

    if (error) handleSupabaseError(error, "recordGamificationEvent");
    if (!data || typeof data !== "object") {
      throw new Error("Supabase no devolvió el evento y estado de gamificación guardados.");
    }

    const payload = data as {
      event: import("../../src/types").GamificationEvent;
      state: import("../../src/types").GamificationState;
    };
    if (!payload.event || !payload.state) {
      throw new Error("Respuesta incompleta al guardar gamificación en Supabase.");
    }
    const courseGamificationState = await new SupabaseCourseRepository(this.client)
      .getGamificationState(profileId, event.courseId);

    return {
      event: payload.event,
      state: courseGamificationState
    };
  }

  async resetUnitProgress(
    courseId: string,
    unitId: string,
    profileId: string = "default-profile"
  ): Promise<{
    clearedLessonOutcomesCount: number;
    clearedUnitOutcomesCount: number;
    clearedSessionsCount: number;
    clearedGamificationEventsCount: number;
    updatedGamificationState: import("../../src/types").GamificationState;
  }> {
    await this.validateUnitBelongsToCourse(courseId, unitId);

    const { data, error } = await this.client.rpc("reset_unit_progress_rpc", {
      p_course_id: courseId,
      p_unit_id: unitId,
      p_profile_id: profileId
    });
    if (error) handleSupabaseError(error, "resetUnitProgress");
    if (!data || typeof data !== "object") {
      throw new Error("Supabase no devolvió el resultado del reinicio.");
    }

    // Reconstruir la proyección SRS del curso tras limpiar los outcomes de la unidad.
    // Si la reconstrucción falla, no se oculta el error: el historial académico
    // ya está guardado, pero la aplicación debe avisar que la proyección necesita
    // reparación antes de mostrar un calendario incorrecto.
    await this.reconstructCourseSRS(courseId, profileId);

    const courseGamificationState = await new SupabaseCourseRepository(this.client)
      .getGamificationState(profileId, courseId);

    return {
      ...(data as {
        clearedLessonOutcomesCount: number;
        clearedUnitOutcomesCount: number;
        clearedSessionsCount: number;
        clearedGamificationEventsCount: number;
        updatedGamificationState: import("../../src/types").GamificationState;
      }),
      updatedGamificationState: courseGamificationState
    };
  }

  // --- Sistema de Repetición Espaciada (SRS por Concepto) ---
  async saveSRSCardStates(
    courseId: string,
    states: import("../../src/types").SRSCardState[],
    profileId: string = "default-profile"
  ): Promise<import("../../src/types").SRSCardState[]> {
    await this.validateCourseExists(courseId);
    if (states.length === 0) return [];

    const rows = states.map(s => ({
      profile_id: profileId,
      course_id: courseId,
      course_knowledge_item_id: s.courseKnowledgeItemId,
      level: s.level,
      interval_days: s.intervalDays,
      good_count: s.goodCount,
      bad_count: s.badCount,
      last_score: s.lastScore ?? null,
      last_outcome_key: s.lastOutcomeKey ?? null,
      last_reviewed_at: s.lastReviewedAt || null,
      next_review_at: s.nextReviewAt,
      algorithm_version: s.algorithmVersion || "1.0.0-srs",
      created_at: s.createdAt || new Date().toISOString(),
      updated_at: s.updatedAt || new Date().toISOString()
    }));

    const { data, error } = await this.client
      .from("srs_card_states")
      .upsert(rows, { onConflict: "profile_id,course_id,course_knowledge_item_id" })
      .select("*");

    if (error) handleSupabaseError(error, "saveSRSCardStates");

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

  async applyOutcomeToSRS(
    courseId: string,
    outcome: import("../../src/types").StudyActivityOutcome | import("../../src/types").ReviewActivityOutcome,
    profileId: string = "default-profile",
    currentDate: Date = new Date()
  ): Promise<import("../../src/types").SRSSummary> {
    const repo = new SupabaseCourseRepository(this.client);
    const [persistedCourseKnowledge, relations] = await Promise.all([
      repo.getCourseKnowledge(courseId),
      repo.getKnowledgeRelations(courseId)
    ]);
    const courseKnowledge = persistedCourseKnowledge || {
      courseId,
      items: [],
      updatedAt: currentDate.toISOString()
    };

    const conceptIds = mapOutcomeToCourseKnowledgeItemIds(outcome, courseKnowledge, relations);
    if (conceptIds.length === 0) {
      return repo.getSRSSummary(courseId, profileId, currentDate);
    }

    const existingStates = await repo.getSRSCardStatesForConcepts(courseId, conceptIds, profileId);
    const updatedStates = conceptIds.map(conceptId => {
      const prevState = existingStates.find(s => s.courseKnowledgeItemId === conceptId);
      return calculateNextSRSState(
        prevState,
        {
          score: outcome.score,
          status: outcome.status,
          occurredAt: outcome.occurredAt,
          idempotencyKey: outcome.idempotencyKey,
          courseId,
          courseKnowledgeItemId: conceptId,
          profileId
        },
        currentDate
      );
    });

    await this.saveSRSCardStates(courseId, updatedStates, profileId);
    return repo.getSRSSummary(courseId, profileId, currentDate);
  }

  async reconstructCourseSRS(
    courseId: string,
    profileId: string = "default-profile",
    currentDate: Date = new Date()
  ): Promise<import("../../src/types").SRSSummary> {
    const repo = new SupabaseCourseRepository(this.client);
    const [courseKnowledge, studyOutcomes, reviewOutcomes, relations] = await Promise.all([
      repo.getCourseKnowledge(courseId),
      repo.getStudyActivityOutcomes(courseId),
      repo.getReviewActivityOutcomes(courseId),
      repo.getKnowledgeRelations(courseId)
    ]);
    if (!courseKnowledge) {
      throw new Error(`No existe memoria de conceptos para el curso ${courseId}.`);
    }

    const projection = reconstructSRSProjection(
      courseId,
      profileId,
      [...studyOutcomes, ...reviewOutcomes],
      courseKnowledge,
      currentDate,
      relations
    );

    const { error: rpcError } = await this.client.rpc(
      "replace_course_srs_projection_atomic_rpc",
      {
        p_course_id: courseId,
        p_profile_id: profileId,
        p_states: projection.states
      }
    );

    if (rpcError) {
      handleSupabaseError(rpcError, "reconstructCourseSRS.rpc");
    }

    return projection.summary;
  }
}
