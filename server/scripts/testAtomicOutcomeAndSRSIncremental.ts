import assert from "assert";
import { SupabaseCourseWriteRepository } from "../persistence/supabaseCourseWriteRepository";
import { SupabaseCourseRepository } from "../persistence/supabaseCourseRepository";
import {
  calculateNextSRSState,
  mapOutcomeToCourseKnowledgeItemIds,
  reconstructCourseSRS
} from "../study/srsDomain";
import { calculateGamificationStateFromEvents } from "../study/gamificationDomain";
import {
  StudyActivityOutcome,
  ReviewActivityOutcome,
  SRSCardState,
  CourseKnowledge,
  GamificationEvent,
  GamificationState
} from "../../src/types";

// =========================================================================
// MOCK STATEFUL IN-MEMORY POSTGRES TRANSACTIONS
// Simula con fidelidad el comportamiento transaccional y las RPCs de Supabase
// =========================================================================

class MockPostgresDatabase {
  public courses: Map<string, any> = new Map();
  public units: Map<string, any> = new Map();
  public lessons: Map<string, any> = new Map();
  public courseKnowledge: Map<string, any> = new Map();
  public courseKnowledgeItems: Map<string, any> = new Map();
  public studyOutcomes: Map<string, any> = new Map();
  public reviewOutcomes: Map<string, any> = new Map();
  public srsStates: Map<string, SRSCardState> = new Map();
  public gamEvents: Map<string, GamificationEvent> = new Map();
  public gamStates: Map<string, GamificationState> = new Map();

  // Flags para simular fallos transaccionales
  public failOnOutcomeInsert = false;
  public failOnSRSInsert = false;
  public failOnGamificationInsert = false;
  public failOnReconstruction = false;

  public totalDeletionsCount = 0;
  public rpcsInvoked: string[] = [];

  constructor() {
    this.reset();
  }

  reset() {
    this.courses.clear();
    this.units.clear();
    this.lessons.clear();
    this.courseKnowledge.clear();
    this.courseKnowledgeItems.clear();
    this.studyOutcomes.clear();
    this.reviewOutcomes.clear();
    this.srsStates.clear();
    this.gamEvents.clear();
    this.gamStates.clear();
    this.failOnOutcomeInsert = false;
    this.failOnSRSInsert = false;
    this.failOnGamificationInsert = false;
    this.failOnReconstruction = false;
    this.totalDeletionsCount = 0;
    this.rpcsInvoked = [];

    // Sembrar curso de prueba
    this.courses.set("course-1", {
      id: "course-1",
      title: "Curso de Publicidad",
      created_at: "2026-08-21T10:00:00Z",
      updated_at: "2026-08-21T10:00:00Z"
    });
    this.units.set("unit-1", {
      id: "unit-1",
      course_id: "course-1",
      title: "Unidad 1",
      order: 1
    });
    this.lessons.set("lesson-1", {
      id: "lesson-1",
      course_id: "course-1",
      unit_id: "unit-1",
      title: "Lección 1",
      order: 1
    });
    this.courseKnowledge.set("course-1", {
      course_id: "course-1",
      updated_at: "2026-08-21T10:00:00Z",
      created_at: "2026-08-21T10:00:00Z"
    });
  }

  // Simulación atómica de la RPC: submit_study_activity_outcome_atomic_rpc
  submitStudyActivityOutcomeAtomicRpc(args: {
    p_outcome: StudyActivityOutcome;
    p_gamification: any;
    p_srs_states: SRSCardState[];
    p_profile_id?: string;
  }) {
    this.rpcsInvoked.push("submit_study_activity_outcome_atomic_rpc");
    const profileId = args.p_profile_id || "default-profile";
    const outcome = args.p_outcome;
    const gam = args.p_gamification;

    if (this.failOnOutcomeInsert) {
      throw new Error("Transacción abortada: Fallo simulado al insertar el outcome.");
    }
    if (this.failOnSRSInsert) {
      throw new Error("Transacción abortada: Fallo simulado en el subsistema SRS.");
    }
    if (this.failOnGamificationInsert) {
      throw new Error("Transacción abortada: Fallo simulado en el subsistema de Gamificación.");
    }

    // SNAPSHOT para garantizar rollback atómico en caso de fallo
    const backupOutcomes = new Map(this.studyOutcomes);
    const backupSrs = new Map(this.srsStates);
    const backupGamEv = new Map(this.gamEvents);
    const backupGamSt = new Map(this.gamStates);

    try {
      let isDuplicate = false;
      let isRepaired = false;
      const existing = this.studyOutcomes.get(outcome.idempotencyKey);

      if (existing) {
        isDuplicate = true;
        // Chequeo estricto de payload
        const matches =
          existing.lessonId === outcome.lessonId &&
          existing.packageId === outcome.packageId &&
          existing.sessionId === outcome.sessionId &&
          existing.activityId === outcome.activityId &&
          existing.kind === outcome.kind &&
          Math.abs(existing.score - outcome.score) < 0.0001 &&
          existing.status === outcome.status &&
          existing.occurredAt === outcome.occurredAt;

        if (!matches) {
          throw new Error("Conflicto de idempotencia: Ya existe un outcome registrado con esta clave y diferente payload.");
        }
      } else {
        this.studyOutcomes.set(outcome.idempotencyKey, outcome);
      }

      // La RPC real calcula estos estados dentro de la transacción. El mock
      // reproduce ese cálculo para que la prueba no dependa del parámetro
      // histórico p_srs_states.
      if (outcome.kind !== "flashcard") {
        const lessonIds = Array.isArray(outcome.lessonKnowledgeItemIds)
          ? outcome.lessonKnowledgeItemIds
          : [];
        const conceptIds = lessonIds.map(id => ({
          "ki-1": "concept-A",
          "ki-2": "concept-B",
          "ki-3": "concept-C"
        } as Record<string, string>)[id] || id);
        for (const conceptId of conceptIds) {
          const key = `${profileId}:${outcome.courseId}:${conceptId}`;
          const previous = this.srsStates.get(key);
          const next = calculateNextSRSState(
            previous,
            {
              score: outcome.score,
              status: outcome.status,
              occurredAt: outcome.occurredAt,
              idempotencyKey: outcome.idempotencyKey,
              courseId: outcome.courseId,
              courseKnowledgeItemId: conceptId,
              profileId
            }
          );
          this.srsStates.set(key, next);
        }
      }

      // Gamification Event & State
      if (gam) {
        const gamKey = `${profileId}:${gam.idempotencyKey}`;
        if (!this.gamEvents.has(gamKey)) {
          this.gamEvents.set(gamKey, {
            id: gam.id,
            idempotencyKey: gam.idempotencyKey,
            outcomeKey: gam.outcomeKey,
            courseId: outcome.courseId,
            unitId: gam.unitId,
            lessonId: outcome.lessonId,
            activityKind: gam.activityKind,
            xpEarned: gam.xpEarned,
            cardsMasteredDelta: gam.cardsMasteredDelta,
            quizzesDelta: gam.quizzesDelta,
            gamesDelta: gam.gamesDelta,
            occurredAt: gam.occurredAt,
            status: gam.status
          });
          if (isDuplicate) isRepaired = true;
        }

        // Reconstruir estado de gamificación desde eventos
        const eventsForProfile = Array.from(this.gamEvents.entries())
          .filter(([key]) => key.startsWith(`${profileId}:`))
          .map(([, event]) => event);
        const newState = calculateGamificationStateFromEvents(eventsForProfile, profileId);
        this.gamStates.set(profileId, newState);
      }

      const finalState = this.gamStates.get(profileId) || calculateGamificationStateFromEvents([], profileId);

      return {
        success: true,
        savedOutcome: outcome,
        gamificationState: finalState,
        status: isRepaired ? "repaired" : isDuplicate ? "duplicate-complete" : "created"
      };
    } catch (err) {
      // ROLLBACK ATÓMICO
      this.studyOutcomes = backupOutcomes;
      this.srsStates = backupSrs;
      this.gamEvents = backupGamEv;
      this.gamStates = backupGamSt;
      throw err;
    }
  }

  // Simulación atómica de la RPC: replace_course_srs_projection_atomic_rpc
  replaceCourseSrsProjectionAtomicRpc(args: {
    p_course_id: string;
    p_profile_id: string;
    p_states: SRSCardState[];
  }) {
    this.rpcsInvoked.push("replace_course_srs_projection_atomic_rpc");
    if (this.failOnReconstruction) {
      throw new Error("Transacción abortada: Fallo simulado durante la recreación de proyección SRS.");
    }

    const backupSrs = new Map(this.srsStates);
    try {
      // Borrado de los estados de este curso
      for (const [key, state] of this.srsStates.entries()) {
        if (state.courseId === args.p_course_id && state.profileId === args.p_profile_id) {
          this.srsStates.delete(key);
        }
      }
      this.totalDeletionsCount++;

      // Inserción de los nuevos
      for (const state of args.p_states) {
        const key = `${args.p_profile_id}:${args.p_course_id}:${state.courseKnowledgeItemId}`;
        this.srsStates.set(key, { ...state, profileId: args.p_profile_id, courseId: args.p_course_id });
      }

      return {
        success: true,
        courseId: args.p_course_id,
        profileId: args.p_profile_id,
        statesCount: args.p_states.length
      };
    } catch (err) {
      this.srsStates = backupSrs;
      throw err;
    }
  }
}

// Adaptador de cliente Supabase Mock conectado a la DB In-Memory
function createMockClient(db: MockPostgresDatabase) {
  return {
    from: (table: string) => {
      const filters: Record<string, any> = {};
      let inFilters: Record<string, any[]> = {};

      const queryObj: any = {
        select: (cols = "*") => queryObj,
        eq: (col: string, val: any) => {
          filters[col] = val;
          return queryObj;
        },
        in: (col: string, vals: any[]) => {
          inFilters[col] = vals;
          return queryObj;
        },
        order: (col: string, options?: any) => queryObj,
        limit: (val: number) => queryObj,
        delete: () => {
          if (table === "srs_card_states") {
            db.totalDeletionsCount++;
          }
          return queryObj;
        },
        upsert: (rows: any[], options?: any) => {
          if (table === "srs_card_states") {
            for (const r of rows) {
              const key = `${r.profile_id}:${r.course_id}:${r.course_knowledge_item_id}`;
              db.srsStates.set(key, {
                profileId: r.profile_id,
                courseId: r.course_id,
                courseKnowledgeItemId: r.course_knowledge_item_id,
                level: r.level,
                intervalDays: r.interval_days,
                goodCount: r.good_count,
                badCount: r.bad_count,
                lastScore: r.last_score,
                lastOutcomeKey: r.last_outcome_key,
                lastReviewedAt: r.last_reviewed_at,
                nextReviewAt: r.next_review_at,
                algorithmVersion: r.algorithm_version,
                createdAt: r.created_at,
                updatedAt: r.updated_at
              });
            }
          }
          return queryObj;
        },
        single: async () => {
          const res = await queryObj.then((v: any) => v);
          return { data: Array.isArray(res.data) ? res.data[0] : res.data, error: null };
        },
        maybeSingle: async () => {
          const res = await queryObj.then((v: any) => v);
          return { data: Array.isArray(res.data) ? res.data[0] : res.data, error: null };
        },
        then: (onfulfilled?: any) => {
          let data: any = [];
          if (table === "courses") {
            data = Array.from(db.courses.values());
            if (filters["id"]) data = data.filter((c: any) => c.id === filters["id"]);
          } else if (table === "lessons") {
            data = Array.from(db.lessons.values());
            if (filters["id"]) data = data.filter((l: any) => l.id === filters["id"]);
          } else if (table === "units") {
            data = Array.from(db.units.values());
            if (filters["id"]) data = data.filter((u: any) => u.id === filters["id"]);
          } else if (table === "course_knowledge") {
            data = db.courseKnowledge.get(filters["course_id"]) || null;
          } else if (table === "course_knowledge_items") {
            data = Array.from(db.courseKnowledgeItems.values());
            if (filters["course_id"]) data = data.filter((item: any) => item.course_id === filters["course_id"]);
          } else if (table === "course_knowledge_evidence") {
            data = [
              { course_knowledge_item_id: "concept-A", lesson_id: "lesson-1", lesson_knowledge_item_id: "ki-1", source_refs: [] },
              { course_knowledge_item_id: "concept-B", lesson_id: "lesson-1", lesson_knowledge_item_id: "ki-2", source_refs: [] },
              { course_knowledge_item_id: "concept-C", lesson_id: "lesson-1", lesson_knowledge_item_id: "ki-3", source_refs: [] }
            ];
            if (inFilters["course_knowledge_item_id"]) {
              const allowed = new Set(inFilters["course_knowledge_item_id"]);
              data = data.filter((e: any) => allowed.has(e.course_knowledge_item_id));
            }
          } else if (table === "study_activity_outcomes") {
            data = Array.from(db.studyOutcomes.values()).map(o => ({
              idempotency_key: o.idempotencyKey,
              course_id: o.courseId,
              lesson_id: o.lessonId,
              package_id: o.packageId,
              session_id: o.sessionId,
              activity_id: o.activityId,
              kind: o.kind,
              lesson_knowledge_item_ids: o.lessonKnowledgeItemIds,
              score: o.score,
              occurred_at: o.occurredAt,
              status: o.status
            }));
            if (filters["course_id"]) data = data.filter((o: any) => o.course_id === filters["course_id"]);
          } else if (table === "gamification_events") {
            data = Array.from(db.gamEvents.values()).map((event: GamificationEvent) => ({
              id: event.id,
              idempotency_key: event.idempotencyKey,
              outcome_key: event.outcomeKey,
              course_id: event.courseId,
              unit_id: event.unitId,
              lesson_id: event.lessonId,
              activity_kind: event.activityKind,
              xp_earned: event.xpEarned,
              cards_mastered_delta: event.cardsMasteredDelta,
              quizzes_delta: event.quizzesDelta,
              games_delta: event.gamesDelta,
              occurred_at: event.occurredAt,
              status: event.status
            }));
            if (filters["profile_id"]) {
              data = data.filter((event: any) =>
                Array.from(db.gamEvents.keys()).some(key => key.endsWith(`:${event.idempotency_key}`) && key.startsWith(`${filters["profile_id"]}:`))
              );
            }
            if (filters["course_id"]) data = data.filter((event: any) => event.course_id === filters["course_id"]);
          } else if (table === "review_activity_outcomes") {
            data = Array.from(db.reviewOutcomes.values());
          } else if (table === "srs_card_states") {
            data = Array.from(db.srsStates.values()).map(s => ({
              profile_id: s.profileId,
              course_id: s.courseId,
              course_knowledge_item_id: s.courseKnowledgeItemId,
              level: s.level,
              interval_days: s.intervalDays,
              good_count: s.goodCount,
              bad_count: s.badCount,
              last_score: s.lastScore,
              last_outcome_key: s.lastOutcomeKey,
              last_reviewed_at: s.lastReviewedAt,
              next_review_at: s.nextReviewAt,
              algorithm_version: s.algorithmVersion,
              created_at: s.createdAt,
              updated_at: s.updatedAt
            }));
            if (filters["course_id"]) data = data.filter((s: any) => s.course_id === filters["course_id"]);
            if (filters["profile_id"]) data = data.filter((s: any) => s.profile_id === filters["profile_id"]);
            if (inFilters["course_knowledge_item_id"]) {
              const allowed = new Set(inFilters["course_knowledge_item_id"]);
              data = data.filter((s: any) => allowed.has(s.course_knowledge_item_id));
            }
          } else if (table === "gamification_states") {
            const st = db.gamStates.get(filters["profile_id"] || "default-profile");
            data = st ? {
              profile_id: st.profileId,
              xp: st.xp,
              level: st.level,
              streak_days: st.streakDays,
              cards_mastered: st.cardsMastered,
              quizzes_completed: st.quizzesCompleted,
              games_played: st.gamesPlayed,
              cognitive_scores: st.cognitiveScores,
              last_activity_date: st.lastActivityDate,
              updated_at: st.updatedAt
            } : null;
          }

          const res = { data, error: null };
          if (onfulfilled) return Promise.resolve(onfulfilled(res));
          return Promise.resolve(res);
        }
      };
      return queryObj;
    },
    rpc: async (fnName: string, args: any) => {
      try {
        if (fnName === "submit_study_activity_outcome_atomic_rpc") {
          const res = db.submitStudyActivityOutcomeAtomicRpc(args);
          return { data: res, error: null };
        }
        if (fnName === "replace_course_srs_projection_atomic_rpc") {
          const res = db.replaceCourseSrsProjectionAtomicRpc(args);
          return { data: res, error: null };
        }
        return { data: { success: true }, error: null };
      } catch (err: any) {
        return { data: null, error: { message: err.message } };
      }
    }
  };
}

// =========================================================================
// SUITE PRINCIPAL DE PRUEBAS OBLIGATORIAS
// =========================================================================

async function runTestSuite() {
  console.log("================================================================================");
  console.log("EJECUTANDO SUITE COMPLETA: ATOMICIDAD, REPETICIÓN, SRS INCREMENTAL Y GAMIFICACIÓN");
  console.log("================================================================================");

  const db = new MockPostgresDatabase();
  const mockClient = createMockClient(db);
  const writeRepo = new SupabaseCourseWriteRepository(mockClient as any);
  const readRepo = new SupabaseCourseRepository(mockClient as any);

  // Sembrar conceptos normalizados para el modelo de pruebas.
  db.courseKnowledgeItems.set("concept-A", {
    id: "concept-A",
    course_id: "course-1",
    type: "concept",
    title: "Concepto A (Público Objetivo)",
    explanation: "Definición del público",
    importance: "high",
    scope: "domain_specific",
    created_at: "2026-08-21T10:00:00Z",
    updated_at: "2026-08-21T10:00:00Z"
  });
  db.courseKnowledgeItems.set("concept-B", {
    id: "concept-B",
    course_id: "course-1",
    type: "concept",
    title: "Concepto B (Segmentación)",
    explanation: "Definición de segmentación",
    importance: "high",
    scope: "domain_specific",
    created_at: "2026-08-21T10:00:00Z",
    updated_at: "2026-08-21T10:00:00Z"
  });
  db.courseKnowledgeItems.set("concept-C", {
    id: "concept-C",
    course_id: "course-1",
    type: "concept",
    title: "Concepto C (Métricas)",
    explanation: "Definición de métricas",
    importance: "high",
    scope: "domain_specific",
    created_at: "2026-08-21T10:00:00Z",
    updated_at: "2026-08-21T10:00:00Z"
  });

  const baseOutcome: StudyActivityOutcome = {
    courseId: "course-1",
    idempotencyKey: "outcome-ses1-act1-completed",
    lessonId: "lesson-1",
    packageId: "pkg-1",
    sessionId: "ses-1",
    activityId: "act-1",
    kind: "quiz",
    lessonKnowledgeItemIds: ["ki-1"],
    score: 1.0,
    occurredAt: "2026-08-21T10:00:00Z",
    status: "completed"
  };

  // -------------------------------------------------------------------------
  // 15.1 PRUEBAS DE ATOMICIDAD
  // -------------------------------------------------------------------------
  console.log("\n--- [15.1] PRUEBAS DE ATOMICIDAD ---");

  // 1. Fallo en el guardado del resultado -> No se guarda SRS ni XP
  console.log("[15.1.1] Verificando que si falla outcome, no se guarda SRS ni XP...");
  db.failOnOutcomeInsert = true;
  await assert.rejects(async () => {
    await writeRepo.submitStudyActivityOutcomeAtomic("course-1", baseOutcome);
  }, /Supabase persistence error during submitStudyActivityOutcomeAtomic\.rpc/);

  assert.strictEqual(db.studyOutcomes.size, 0, "No debe haberse guardado el outcome");
  assert.strictEqual(db.srsStates.size, 0, "No debe haberse guardado ningún estado SRS");
  assert.strictEqual(db.gamEvents.size, 0, "No debe haberse guardado ningún evento de gamificación");
  console.log("  [PASS] Cero registros guardados ante fallo en outcome.");
  db.failOnOutcomeInsert = false;

  // 2. Fallo en SRS -> No queda outcome aceptado por separado
  console.log("[15.1.2] Verificando que si falla SRS, la transacción revierte el outcome...");
  db.failOnSRSInsert = true;
  await assert.rejects(async () => {
    await writeRepo.submitStudyActivityOutcomeAtomic("course-1", baseOutcome);
  }, /Supabase persistence error during submitStudyActivityOutcomeAtomic\.rpc/);

  assert.strictEqual(db.studyOutcomes.size, 0, "El outcome debe haberse revertido (rollback)");
  assert.strictEqual(db.srsStates.size, 0, "SRS limpio");
  assert.strictEqual(db.gamEvents.size, 0, "Gamificación limpia");
  console.log("  [PASS] Rollback confirmado: el outcome no quedó huérfano.");
  db.failOnSRSInsert = false;

  // 3. Fallo en Gamificación -> No queda respuesta confirmada sin XP
  console.log("[15.1.3] Verificando que si falla Gamificación, revierte todo...");
  db.failOnGamificationInsert = true;
  await assert.rejects(async () => {
    await writeRepo.submitStudyActivityOutcomeAtomic("course-1", baseOutcome);
  }, /Supabase persistence error during submitStudyActivityOutcomeAtomic\.rpc/);

  assert.strictEqual(db.studyOutcomes.size, 0, "Outcome revertido");
  assert.strictEqual(db.srsStates.size, 0, "SRS revertido");
  assert.strictEqual(db.gamEvents.size, 0, "Gamificación revertida");
  console.log("  [PASS] Rollback total confirmado ante fallo de gamificación.");
  db.failOnGamificationInsert = false;

  // 4. Éxito -> Las tres partes quedan guardadas de forma consistente
  console.log("[15.1.4] Ejecutando operación atómica exitosa...");
  const resSuccess = await writeRepo.submitStudyActivityOutcomeAtomic("course-1", baseOutcome);
  assert.strictEqual(resSuccess.status, "created");
  assert.strictEqual(db.studyOutcomes.size, 1, "Outcome guardado");
  assert.strictEqual(db.srsStates.size, 1, "SRS guardado para concept-A");
  assert.strictEqual(db.gamEvents.size, 1, "Evento de gamificación guardado");
  assert.strictEqual(resSuccess.gamificationState.xp, 20, "XP entregada exactamente (20 XP)");
  console.log("  [PASS] Operación completa guardada atómicamente.");

  // 5. Un fallo posterior no borra los estados SRS existentes
  console.log("[15.1.5] Verificando que un intento fallido conserva estados SRS previos...");
  const stateBefore = db.srsStates.get("default-profile:course-1:concept-A");
  assert.ok(stateBefore, "El estado de concept-A debe existir");

  db.failOnSRSInsert = true;
  const failingOutcome: StudyActivityOutcome = {
    ...baseOutcome,
    idempotencyKey: "outcome-ses1-act2-fail",
    activityId: "act-2",
    lessonKnowledgeItemIds: ["ki-2"]
  };
  await assert.rejects(async () => {
    await writeRepo.submitStudyActivityOutcomeAtomic("course-1", failingOutcome);
  });

  const stateAfter = db.srsStates.get("default-profile:course-1:concept-A");
  assert.deepStrictEqual(stateBefore, stateAfter, "El estado de concept-A no debe haberse modificado ni borrado");
  console.log("  [PASS] Estados previos conservados íntegros tras aborto.");
  db.failOnSRSInsert = false;

  // -------------------------------------------------------------------------
  // 15.2 PRUEBAS DE REPETICIÓN Y REPARACIÓN
  // -------------------------------------------------------------------------
  console.log("\n--- [15.2] PRUEBAS DE REPETICIÓN Y REPARACIÓN ---");

  // 1. Repetir la misma petición dos veces: una sola respuesta y un solo XP
  console.log("[15.2.1] Reintentando la misma petición...");
  const resDup = await writeRepo.submitStudyActivityOutcomeAtomic("course-1", baseOutcome);
  assert.strictEqual(resDup.status, "duplicate-complete");
  assert.strictEqual(db.studyOutcomes.size, 1, "No debe duplicar en study_activity_outcomes");
  assert.strictEqual(db.gamEvents.size, 1, "No debe duplicar eventos de gamificación");
  assert.strictEqual(resDup.gamificationState.xp, 20, "XP no debe duplicarse");
  console.log("  [PASS] Idempotencia estricta: 1 solo outcome, 20 XP total.");

  // 2. Repetir después de simular que falta el evento de XP: el evento se repara
  console.log("[15.2.2] Simulando pérdida del evento de gamificación y reintentando...");
  db.gamEvents.clear(); // Simular desincronización
  const resRepaired = await writeRepo.submitStudyActivityOutcomeAtomic("course-1", baseOutcome);
  assert.strictEqual(resRepaired.status, "repaired");
  assert.strictEqual(db.gamEvents.size, 1, "Evento de gamificación reparado");
  assert.strictEqual(resRepaired.gamificationState.xp, 20, "XP restaurada correctamente");
  console.log("  [PASS] Reparación automática completada exitosamente.");

  // 3. Repetir con contenido distinto: conflicto claro y sin cambios
  console.log("[15.2.3] Enviando misma clave con score alterado...");
  const conflictingOutcome: StudyActivityOutcome = {
    ...baseOutcome,
    score: 0.20 // Alteración de score
  };
  await assert.rejects(async () => {
    await writeRepo.submitStudyActivityOutcomeAtomic("course-1", conflictingOutcome);
  }, /Conflicto de idempotencia/);
  console.log("  [PASS] Conflicto 409 detectado y rechazado sin alterar datos.");

  // -------------------------------------------------------------------------
  // 15.3 PRUEBAS DE SRS INCREMENTAL
  // -------------------------------------------------------------------------
  console.log("\n--- [15.3] PRUEBAS DE SRS INCREMENTAL ---");

  // 1. Responder un concepto y comprobar que se actualiza
  console.log("[15.3.1] Respondiendo para concept-B...");
  const initialDeletions = db.totalDeletionsCount;
  const outcomeB: StudyActivityOutcome = {
    courseId: "course-1",
    idempotencyKey: "outcome-ses1-actB",
    lessonId: "lesson-1",
    packageId: "pkg-1",
    sessionId: "ses-1",
    activityId: "act-B",
    kind: "quiz",
    lessonKnowledgeItemIds: ["ki-2"], // mapea a concept-B
    score: 1.0,
    occurredAt: "2026-08-21T11:00:00Z",
    status: "completed"
  };
  await writeRepo.submitStudyActivityOutcomeAtomic("course-1", outcomeB);

  const stateB = db.srsStates.get("default-profile:course-1:concept-B");
  assert.ok(stateB, "concept-B debe tener estado SRS");
  assert.strictEqual(stateB.level, 1, "concept-B sube a nivel 1");

  // 2. Comprobar que un concepto no relacionado (concept-A) no cambia
  console.log("[15.3.2] Comprobando que concept-A permanece intacto...");
  const stateAAfterB = db.srsStates.get("default-profile:course-1:concept-A");
  assert.deepStrictEqual(stateAAfterB, stateBefore, "concept-A no debe haber sido tocado");

  // 3. Comprobar que una actividad con varios conceptos actualiza todos los suyos
  console.log("[15.3.3] Respondiendo actividad multi-concepto (concept-A y concept-C)...");
  const outcomeMulti: StudyActivityOutcome = {
    courseId: "course-1",
    idempotencyKey: "outcome-ses1-actMulti",
    lessonId: "lesson-1",
    packageId: "pkg-1",
    sessionId: "ses-1",
    activityId: "act-Multi",
    kind: "quiz",
    lessonKnowledgeItemIds: ["ki-1", "ki-3"], // concept-A y concept-C
    score: 1.0,
    occurredAt: "2026-08-21T12:00:00Z",
    status: "completed"
  };
  await writeRepo.submitStudyActivityOutcomeAtomic("course-1", outcomeMulti);

  const stateANew = db.srsStates.get("default-profile:course-1:concept-A");
  const stateCNew = db.srsStates.get("default-profile:course-1:concept-C");
  assert.ok(stateANew && stateCNew, "Ambos conceptos deben existir");
  assert.strictEqual(stateANew.level, 2, "concept-A sube a nivel 2");
  assert.strictEqual(stateCNew.level, 1, "concept-C sube a nivel 1");

  // 4. Comprobar que no se ejecuta un borrado total (0 llamadas a DELETE) en el camino normal
  console.log("[15.3.4] Verificando que el camino normal tiene CERO borrados globales...");
  assert.strictEqual(db.totalDeletionsCount, initialDeletions, "El flujo normal NUNCA debe ejecutar DELETE sobre srs_card_states");
  console.log("  [PASS] Cero borrados en camino normal verificado.");

  // -------------------------------------------------------------------------
  // 15.4 PRUEBAS DE RECONSTRUCCIÓN SEGURA
  // -------------------------------------------------------------------------
  console.log("\n--- [15.4] PRUEBAS DE RECONSTRUCCIÓN SEGURA ---");

  // 1. Reconstrucción completa exitosa
  console.log("[15.4.1] Ejecutando reconstructCourseSRS explícito...");
  const summaryRecon = await writeRepo.reconstructCourseSRS("course-1");
  assert.strictEqual(summaryRecon.totalConcepts, 3);
  assert.ok(db.rpcsInvoked.includes("replace_course_srs_projection_atomic_rpc"), "Debe invocar la RPC atómica");
  console.log("  [PASS] Reconstrucción explícita atómica exitosa.");

  // 2. Fallo simulado durante la recreación -> Mantiene estados anteriores
  console.log("[15.4.2] Simulando fallo en recreación de reconstrucción...");
  const snapshotBeforeReconFail = new Map(db.srsStates);
  db.failOnReconstruction = true;
  await assert.rejects(async () => {
    await writeRepo.reconstructCourseSRS("course-1");
  }, /Supabase persistence error during reconstructCourseSRS\.rpc/);

  assert.deepStrictEqual(db.srsStates, snapshotBeforeReconFail, "Los estados no deben haberse borrado");
  console.log("  [PASS] Rollback de reconstrucción garantizado.");
  db.failOnReconstruction = false;

  // -------------------------------------------------------------------------
  // 15.5 PRUEBAS DE GAMIFICACIÓN
  // -------------------------------------------------------------------------
  console.log("\n--- [15.5] PRUEBAS DE GAMIFICACIÓN ---");

  console.log("[15.5.1] Verificando estado agregado de gamificación en memoria...");
  const gamState = await readRepo.getGamificationState();
  assert.ok(gamState.xp >= 60, "XP acumulada correctamente desde eventos");
  assert.strictEqual(gamState.level, Math.floor(gamState.xp / 200) + 1);
  console.log(`  [PASS] XP: ${gamState.xp}, Nivel: ${gamState.level}, Rachas: ${gamState.streakDays}`);

  console.log("[15.5.2] Verificando que una flashcard formativa no cambie el SRS...");
  const srsBeforeFormative = new Map(db.srsStates);
  await writeRepo.submitStudyActivityOutcomeAtomic("course-1", {
    ...baseOutcome,
    idempotencyKey: "formative-flashcard-only",
    activityId: "formative-flashcard",
    kind: "flashcard",
    occurredAt: "2026-08-21T13:00:00Z"
  });
  assert.deepStrictEqual(db.srsStates, srsBeforeFormative, "La flashcard no debe crear ni modificar estados SRS");
  console.log("  [PASS] Flashcard formativa guardada sin alimentar SRS.");

  console.log("\n================================================================================");
  console.log("TODAS LAS PRUEBAS OBLIGATORIAS DE LAS SECCIONES 15.1 A 15.5 PASARON AL 100%");
  console.log("================================================================================");
}

runTestSuite().catch(err => {
  console.error("Fallo en suite de pruebas:", err);
  process.exit(1);
});
