import type { PostgrestError, SupabaseClient } from "@supabase/supabase-js";
import type { SmaUnitKnowledgeMaster } from "../../src/smaExamTypes";
import { SMA_NEXT_VERSION } from "../../src/smaNextTypes";
import { SmaNextConflict, type SmaNextAttempt, type SmaNextSavedAnswer, type SmaNextState } from "./exam";
import type { SmaNextQuestion } from "./engine";

interface SavedMaster {
  id: string;
  master_content: SmaUnitKnowledgeMaster;
}

interface SavedRow {
  id: string;
  engine_version: SmaNextAttempt["engineVersion"];
  kind: SmaNextAttempt["kind"];
  status: string;
  parent_attempt_id: string | null;
  unit_title: string;
  objectives: SmaNextAttempt["objectives"];
  prior_coverage: string[];
  sma_next_unit_masters: { source_fingerprint: string };
  sma_next_questions: Array<{
    id: string;
    position: number;
    prompt: string;
    scenario_key: string;
    targets: SmaNextQuestion["targets"];
    sma_next_answers: AnswerRow | AnswerRow[] | null;
  }>;
}

interface AnswerRow {
  question_id: string;
  submission_id: string;
  answer_text: string;
  evaluation: SmaNextSavedAnswer["evaluation"];
}

const attemptColumns = `
  id, engine_version, kind, status, parent_attempt_id, unit_title, objectives, prior_coverage,
  sma_next_unit_masters(source_fingerprint),
  sma_next_questions(id, position, prompt, scenario_key, targets,
    sma_next_answers(question_id, submission_id, answer_text, evaluation))
`;
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

function requireSuccess(error: PostgrestError | null, operation: string): void {
  if (!error) return;
  if (error.code === "SM001") throw new SmaNextConflict(error.message);
  console.warn("[SMA Supabase]", { operation, code: error.code });
  throw new Error("Falló la persistencia del SMA en Supabase.");
}

function fromRow(row: SavedRow): SmaNextAttempt {
  const ordered = [...row.sma_next_questions].sort((a, b) => a.position - b.position);
  const answers = ordered.flatMap(question => {
    const joined = question.sma_next_answers;
    const answer = Array.isArray(joined) ? joined[0] : joined;
    return answer ? [{
      questionId: answer.question_id,
      submissionId: answer.submission_id,
      answer: answer.answer_text,
      evaluation: answer.evaluation
    }] : [];
  });
  return {
    id: row.id,
    engineVersion: row.engine_version,
    kind: row.kind,
    parentId: row.parent_attempt_id ?? undefined,
    sourceFingerprint: row.sma_next_unit_masters.source_fingerprint,
    unitTitle: row.unit_title,
    objectives: row.objectives,
    priorCoverage: row.prior_coverage,
    superseded: row.status === "superseded",
    questions: ordered.map(q => ({ id: q.id, prompt: q.prompt, scenarioKey: q.scenario_key, targets: q.targets })),
    answers
  };
}

export class SmaNextSupabaseStore {
  constructor(
    private readonly client: SupabaseClient,
    private readonly courseId: string,
    private readonly unitId: string,
    private readonly studentId: string
  ) {}

  private get scope() {
    return { p_course_id: this.courseId, p_unit_id: this.unitId, p_student_id: this.studentId };
  }

  async assertMembership() {
    const { data, error } = await this.client.from("course_members")
      .select("id").eq("course_id", this.courseId).eq("user_id", this.studentId).maybeSingle();
    requireSuccess(error, "membership");
    if (!data) throw new SmaNextConflict("El estudiante de prueba no pertenece a este curso.");
  }

  async read(attemptId?: string): Promise<SmaNextState> {
    if (attemptId && !uuid.test(attemptId)) return { version: SMA_NEXT_VERSION, attempts: [] };
    const query = this.client.from("sma_next_attempts").select(attemptColumns)
      .eq("course_id", this.courseId).eq("unit_id", this.unitId).eq("student_id", this.studentId);
    const result = attemptId
      ? await query.eq("id", attemptId).limit(1)
      : await query.order("created_at", { ascending: false }).order("id", { ascending: false }).limit(6);
    requireSuccess(result.error, "read");
    return {
      version: SMA_NEXT_VERSION,
      attempts: ((result.data ?? []) as unknown as SavedRow[]).reverse().map(fromRow)
    };
  }

  async getMaster(fingerprint: string, generatorVersion: string): Promise<SavedMaster | null> {
    const result = await this.client.from("sma_next_unit_masters").select("id,master_content")
      .eq("course_id", this.courseId).eq("unit_id", this.unitId)
      .eq("source_fingerprint", fingerprint).eq("generator_version", generatorVersion).maybeSingle();
    requireSuccess(result.error, "master");
    return result.data;
  }

  async saveMaster(master: SmaUnitKnowledgeMaster): Promise<SavedMaster> {
    const { error } = await this.client.from("sma_next_unit_masters").upsert({
      course_id: this.courseId,
      unit_id: this.unitId,
      source_fingerprint: master.sourceFingerprint,
      generator_version: master.generatorVersion,
      master_content: master
    }, { onConflict: "course_id,unit_id,source_fingerprint,generator_version", ignoreDuplicates: true });
    requireSuccess(error, "save master");
    const persisted = await this.getMaster(master.sourceFingerprint, master.generatorVersion);
    if (!persisted) throw new Error("No se encontró el documento maestro guardado.");
    return persisted;
  }

  async createAttempt(masterId: string, attempt: SmaNextAttempt): Promise<string> {
    const { data, error } = await this.client.rpc("sma_next_create_attempt", {
      ...this.scope,
      p_master_id: masterId,
      p_attempt: {
        id: attempt.id,
        parent_attempt_id: attempt.parentId ?? null,
        engine_version: attempt.engineVersion,
        unit_title: attempt.unitTitle,
        kind: attempt.kind,
        objectives: attempt.objectives,
        prior_coverage: attempt.priorCoverage
      },
      p_questions: attempt.questions.map((q, index) => ({
        id: q.id, position: index + 1, prompt: q.prompt, scenario_key: q.scenarioKey, targets: q.targets
      }))
    });
    requireSuccess(error, "create attempt");
    if (typeof data !== "string") throw new Error("No se devolvió el identificador del examen guardado.");
    return data;
  }

  async saveAnswer(attemptId: string, answer: SmaNextSavedAnswer): Promise<void> {
    const { error } = await this.client.rpc("sma_next_save_answer", {
      ...this.scope,
      p_attempt_id: attemptId,
      p_question_id: answer.questionId,
      p_submission_id: answer.submissionId,
      p_answer_text: answer.answer,
      p_evaluation: answer.evaluation
    });
    requireSuccess(error, "save answer");
  }
}
