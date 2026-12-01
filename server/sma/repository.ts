import crypto from "crypto";
import { SupabaseClient } from "@supabase/supabase-js";
import {
  SmaExamAnswer,
  SmaExamAttempt,
  SmaExamEvaluation,
  SmaExamInteraction,
  SmaExamPackage,
  SmaExamPublicPackage
} from "../../src/smaExamTypes";
import { SMA_ASR_ATOMIC_RPC, SMA_ASR_TABLES } from "./asrTables";

function asStringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter(item => typeof item === "string") : [];
}

function asObject(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function repositoryError(operation: string, error: { message?: string } | null | undefined): Error {
  return new Error(`Supabase persistence error during ${operation}: ${error?.message || "error desconocido"}`);
}

function correctChoiceFromOutline(value: unknown): string | undefined {
  const outline = asStringArray(value);
  const marker = outline
    .map(item => item.trim().match(/^(?:correctChoiceId|opción correcta)\s*[:=]\s*([A-C])$/i))
    .find(Boolean);
  return marker?.[1]?.toUpperCase();
}

function bridgeIdsFromOutline(value: unknown): string[] {
  const outline = asStringArray(value);
  const marker = outline.find(item => /^coverageBridgeIds\s*:/i.test(item.trim()));
  if (!marker) return [];
  return marker
    .replace(/^coverageBridgeIds\s*:/i, "")
    .split(",")
    .map(item => item.trim())
    .filter(Boolean);
}

function isMissingCorrectChoiceColumn(error: { message?: string } | null | undefined): boolean {
  return /correct_choice_id.*schema cache|schema cache.*correct_choice_id/i.test(error?.message || "");
}

function mapEvaluation(row: any): SmaExamEvaluation {
  return {
    verdict: row.verdict,
    score: Number(row.score),
    strengths: row.strengths,
    gaps: row.gaps,
    feedback: row.feedback,
    evaluatedCoverageItemIds: asStringArray(row.evaluated_coverage_item_ids),
    evaluatorVersion: row.evaluator_version,
    model: row.model,
    sourceFragmentIds: asStringArray(row.source_fragment_ids),
    evaluatedAt: row.evaluated_at
  };
}

function mapAnswer(row: any, evaluation?: any): SmaExamAnswer {
  return {
    id: row.id,
    attemptId: row.attempt_id,
    interactionId: row.interaction_id,
    responseText: row.response_text,
    status: row.status,
    submittedAt: row.submitted_at,
    evaluation: evaluation ? mapEvaluation(evaluation) : undefined
  };
}

function mapInteraction(row: any, fallbackMethodId: string, fallbackMethodVersion: string): SmaExamInteraction {
  const referenceAnswerOutline = asStringArray(row.reference_answer_outline);
  return {
    id: row.id,
    packageId: row.package_id,
    position: Number(row.position),
    interactionType: "chat",
    prompt: row.prompt,
    title: row.title || undefined,
    stimulus: row.stimulus || undefined,
    choices: Array.isArray(row.choices) ? row.choices : undefined,
    correctChoiceId: row.correct_choice_id
      ? String(row.correct_choice_id).toUpperCase()
      : correctChoiceFromOutline(referenceAnswerOutline),
    responseInstruction: row.response_instruction || undefined,
    scenarioKey: row.scenario_key || undefined,
    methodId: row.method_id || fallbackMethodId,
    methodVersion: row.method_version || fallbackMethodVersion,
    coverageItemIds: asStringArray(row.coverage_item_ids),
    coverageBridgeIds: bridgeIdsFromOutline(referenceAnswerOutline),
    requiredLessonIds: asStringArray(row.required_lesson_ids),
    sourceFragmentIds: asStringArray(row.source_fragment_ids),
    rubric: Array.isArray(row.rubric) ? row.rubric : [],
    referenceAnswerOutline
  };
}

function mapPackage(row: any, interactions: SmaExamInteraction[]): SmaExamPackage {
  const methodIds = asStringArray(row.method_ids);
  const fallbackMethodIds = methodIds.length > 0 ? methodIds : (row.method_id ? [row.method_id] : []);
  const storedPlan = asObject(row.method_plan);
  const plan = Array.isArray(storedPlan.blocks)
    ? storedPlan as unknown as SmaExamPackage["plan"]
    : {
      plannerId: row.method_id || "legacy",
      plannerVersion: row.method_version || "legacy",
      blocks: fallbackMethodIds.map((methodId, index) => ({
        order: index + 1,
        methodId,
        methodVersion: row.method_version || "legacy",
        methodName: methodId,
        reason: row.selection_reason || "Método guardado anteriormente."
      }))
    };
  return {
    id: row.id,
    courseId: row.course_id,
    unitId: row.unit_id,
    masterId: row.master_id || "",
    masterVersion: row.master_version === null || row.master_version === undefined ? 0 : Number(row.master_version),
    methodId: row.method_id,
    methodVersion: row.method_version,
    methodIds: fallbackMethodIds,
    plan,
    generatorVersion: row.generator_version,
    evaluatorVersion: row.evaluator_version,
    provider: row.provider,
    model: row.model,
    sourceFingerprint: row.source_fingerprint,
    status: row.status,
    generatedAt: row.generated_at,
    updatedAt: row.updated_at,
    errorMessage: row.error_message || undefined,
    includedLessonIds: asStringArray(row.included_lesson_ids),
    caseTitle: row.case_title,
    caseNarrative: row.case_narrative,
    selectionReason: row.selection_reason,
    scenarioKeys: asStringArray(row.scenario_keys),
    coverage: asObject(row.coverage) as unknown as SmaExamPackage["coverage"],
    interactions,
    version: Number(row.version),
    isCurrent: Boolean(row.is_current)
  };
}

function mapAttempt(row: any, answers: SmaExamAnswer[]): SmaExamAttempt {
  return {
    id: row.id,
    courseId: row.course_id,
    unitId: row.unit_id,
    packageId: row.package_id,
    methodId: row.method_id,
    methodVersion: row.method_version,
    profileId: row.profile_id,
    status: row.status,
    interactionIds: asStringArray(row.interaction_ids),
    currentInteractionIndex: Number(row.current_interaction_index),
    evaluatedCoverageItemIds: asStringArray(row.evaluated_coverage_item_ids),
    startedAt: row.started_at,
    completedAt: row.completed_at || undefined,
    finalScore: row.final_score === null || row.final_score === undefined ? undefined : Number(row.final_score),
    finalVerdict: row.final_verdict || undefined,
    answers
  };
}

export function toPublicSmaPackage(examPackage: SmaExamPackage, methodName: string): SmaExamPublicPackage {
  return {
    id: examPackage.id,
    courseId: examPackage.courseId,
    unitId: examPackage.unitId,
    masterId: examPackage.masterId,
    masterVersion: examPackage.masterVersion,
    methodId: examPackage.methodId,
    methodName,
    status: examPackage.status,
    generatedAt: examPackage.generatedAt,
    updatedAt: examPackage.updatedAt,
    includedLessonIds: examPackage.includedLessonIds,
    caseTitle: examPackage.caseTitle,
    caseNarrative: examPackage.caseNarrative,
    scenarioKeys: examPackage.scenarioKeys,
    coverage: {
      coveredCount: examPackage.coverage.coveredItemIds.length,
      totalCount: examPackage.coverage.items.length,
      includedLessonCount: examPackage.coverage.includedLessonIds.length
    },
    interactions: examPackage.interactions.map(interaction => ({
      id: interaction.id,
      position: interaction.position,
      interactionType: interaction.interactionType,
      prompt: interaction.prompt,
      title: interaction.title,
      stimulus: interaction.stimulus,
      ...(interaction.choices?.length ? { choices: interaction.choices } : {}),
      responseInstruction: interaction.responseInstruction
    })),
    version: examPackage.version
  };
}

export class SmaExamRepository {
  constructor(private client: SupabaseClient) {}

  async getCurrentPackage(courseId: string, unitId: string): Promise<SmaExamPackage | null> {
    const { data, error } = await this.client
      .from(SMA_ASR_TABLES.packages)
      .select("*")
      .eq("course_id", courseId)
      .eq("unit_id", unitId)
      .eq("is_current", true)
      .maybeSingle();
    if (error) throw repositoryError("sma.getCurrentPackage", error);
    return data ? this.loadPackage(data) : null;
  }

  async getPackageById(packageId: string, courseId: string, unitId: string): Promise<SmaExamPackage | null> {
    const { data, error } = await this.client
      .from(SMA_ASR_TABLES.packages)
      .select("*")
      .eq("id", packageId)
      .eq("course_id", courseId)
      .eq("unit_id", unitId)
      .maybeSingle();
    if (error) throw repositoryError("sma.getPackageById", error);
    return data ? this.loadPackage(data) : null;
  }

  async getLatestVersion(courseId: string, unitId: string): Promise<number> {
    const { data, error } = await this.client
      .from(SMA_ASR_TABLES.packages)
      .select("version")
      .eq("course_id", courseId)
      .eq("unit_id", unitId)
      .order("version", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) throw repositoryError("sma.getLatestVersion", error);
    return data ? Number(data.version) : 0;
  }

  async getRecentMethodAndScenarioHistory(courseId: string, unitId: string, limit = 5): Promise<{ methodIds: string[]; scenarioKeys: string[] }> {
    const { data, error } = await this.client
      .from(SMA_ASR_TABLES.packages)
      .select("id,method_id,method_ids,scenario_keys")
      .eq("course_id", courseId)
      .eq("unit_id", unitId)
      .order("version", { ascending: false })
      .limit(limit);
    if (error) throw repositoryError("sma.getRecentMethodAndScenarioHistory", error);
    const packageIds = (data || []).map(row => row.id).filter(Boolean);
    const { data: interactionRows, error: interactionError } = packageIds.length === 0
      ? { data: [], error: null }
      : await this.client.from(SMA_ASR_TABLES.interactions).select("package_id,method_id").in("package_id", packageIds);
    if (interactionError) throw repositoryError("sma.getRecentMethodAndScenarioHistory.interactions", interactionError);
    return {
      methodIds: [...new Set([
        ...(data || []).flatMap(row => asStringArray(row.method_ids)),
        ...(data || []).map(row => row.method_id).filter(Boolean),
        ...(interactionRows || []).map(row => row.method_id).filter(Boolean)
      ])],
      scenarioKeys: [...new Set((data || []).flatMap(row => asStringArray(row.scenario_keys)))]
    };
  }

  async getLatestCompletedCoverage(courseId: string, unitId: string, profileId: string): Promise<string[]> {
    const { data, error } = await this.client
      .from(SMA_ASR_TABLES.attempts)
      .select("evaluated_coverage_item_ids")
      .eq("course_id", courseId)
      .eq("unit_id", unitId)
      .eq("profile_id", profileId)
      .eq("status", "completed")
      .order("completed_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) throw repositoryError("sma.getLatestCompletedCoverage", error);
    return asStringArray(data?.evaluated_coverage_item_ids);
  }

  private async loadPackage(row: any): Promise<SmaExamPackage> {
    const { data, error } = await this.client
      .from(SMA_ASR_TABLES.interactions)
      .select("*")
      .eq("package_id", row.id)
      .order("position", { ascending: true });
    if (error) throw repositoryError("sma.loadPackage.interactions", error);
    return mapPackage(row, (data || []).map(interaction => mapInteraction(interaction, row.method_id, row.method_version)));
  }

  async savePackage(examPackage: SmaExamPackage): Promise<SmaExamPackage> {
    const previousCurrent = await this.getCurrentPackage(examPackage.courseId, examPackage.unitId);
    const packageRow = {
      id: examPackage.id,
      course_id: examPackage.courseId,
      unit_id: examPackage.unitId,
      master_id: examPackage.masterId,
      master_version: examPackage.masterVersion,
      method_id: examPackage.methodId,
      method_version: examPackage.methodVersion,
      method_ids: examPackage.methodIds,
      method_plan: examPackage.plan,
      generator_version: examPackage.generatorVersion,
      evaluator_version: examPackage.evaluatorVersion,
      provider: examPackage.provider,
      model: examPackage.model,
      source_fingerprint: examPackage.sourceFingerprint,
      status: examPackage.status,
      generated_at: examPackage.generatedAt,
      updated_at: examPackage.updatedAt,
      error_message: examPackage.errorMessage || null,
      included_lesson_ids: examPackage.includedLessonIds,
      case_title: examPackage.caseTitle,
      case_narrative: examPackage.caseNarrative,
      selection_reason: examPackage.selectionReason,
      scenario_keys: examPackage.scenarioKeys,
      coverage: examPackage.coverage,
      is_current: false,
      version: examPackage.version
    };
    const { error: packageError } = await this.client.from(SMA_ASR_TABLES.packages).insert(packageRow);
    if (packageError) throw repositoryError("sma.savePackage.package", packageError);
    try {
      const interactionRows = examPackage.interactions.map(interaction => ({
        id: interaction.id,
        package_id: examPackage.id,
        course_id: examPackage.courseId,
        unit_id: examPackage.unitId,
        position: interaction.position,
        interaction_type: interaction.interactionType,
        prompt: interaction.prompt,
        title: interaction.title || null,
        stimulus: interaction.stimulus || null,
        choices: interaction.choices || [],
        correct_choice_id: interaction.correctChoiceId || null,
        response_instruction: interaction.responseInstruction || null,
        scenario_key: interaction.scenarioKey || null,
        method_id: interaction.methodId || examPackage.methodId,
        method_version: interaction.methodVersion || examPackage.methodVersion,
        coverage_item_ids: interaction.coverageItemIds,
        required_lesson_ids: interaction.requiredLessonIds,
        source_fragment_ids: interaction.sourceFragmentIds,
        rubric: interaction.rubric,
        reference_answer_outline: interaction.referenceAnswerOutline
      }));
      const { error: interactionError } = await this.client.from(SMA_ASR_TABLES.interactions).insert(interactionRows);
      if (interactionError && isMissingCorrectChoiceColumn(interactionError)) {
        const legacyInteractionRows = interactionRows.map(({ correct_choice_id: _correctChoiceId, ...row }) => row);
        const { error: legacyInteractionError } = await this.client.from(SMA_ASR_TABLES.interactions).insert(legacyInteractionRows);
        if (legacyInteractionError) throw repositoryError("sma.savePackage.interactions.compatibility", legacyInteractionError);
      } else if (interactionError) {
        throw repositoryError("sma.savePackage.interactions", interactionError);
      }

      const { error: oldPackageError } = await this.client
        .from(SMA_ASR_TABLES.packages)
        .update({ is_current: false })
        .eq("course_id", examPackage.courseId)
        .eq("unit_id", examPackage.unitId)
        .eq("is_current", true);
      if (oldPackageError) throw repositoryError("sma.savePackage.closePrevious", oldPackageError);
      const { error: currentError } = await this.client
        .from(SMA_ASR_TABLES.packages)
        .update({ is_current: true })
        .eq("id", examPackage.id);
      if (currentError) throw repositoryError("sma.savePackage.activate", currentError);
      const { error: oldAttemptError } = await this.client
        .from(SMA_ASR_TABLES.attempts)
        .update({ status: "abandoned", completed_at: new Date().toISOString() })
        .eq("course_id", examPackage.courseId)
        .eq("unit_id", examPackage.unitId)
        .eq("status", "in_progress")
        .neq("package_id", examPackage.id);
      if (oldAttemptError) throw repositoryError("sma.savePackage.abandonOldAttempts", oldAttemptError);
    } catch (error) {
      await this.client.from(SMA_ASR_TABLES.packages).delete().eq("id", examPackage.id);
      if (previousCurrent) {
        await this.client
          .from(SMA_ASR_TABLES.packages)
          .update({ is_current: true })
          .eq("id", previousCurrent.id);
      }
      throw error;
    }
    return { ...examPackage, isCurrent: true };
  }

  async getActiveAttempt(courseId: string, unitId: string, profileId: string, packageId?: string): Promise<SmaExamAttempt | null> {
    let query = this.client
      .from(SMA_ASR_TABLES.attempts)
      .select("*")
      .eq("course_id", courseId)
      .eq("unit_id", unitId)
      .eq("profile_id", profileId)
      .eq("status", "in_progress");
    if (packageId) query = query.eq("package_id", packageId);
    const { data, error } = await query.order("started_at", { ascending: false }).limit(1).maybeSingle();
    if (error) throw repositoryError("sma.getActiveAttempt", error);
    return data ? this.loadAttempt(data) : null;
  }

  async getAttempt(attemptId: string, courseId: string, unitId: string): Promise<SmaExamAttempt | null> {
    const { data, error } = await this.client
      .from(SMA_ASR_TABLES.attempts)
      .select("*")
      .eq("id", attemptId)
      .eq("course_id", courseId)
      .eq("unit_id", unitId)
      .maybeSingle();
    if (error) throw repositoryError("sma.getAttempt", error);
    return data ? this.loadAttempt(data) : null;
  }

  async abandonAttempt(attemptId: string): Promise<void> {
    const { error } = await this.client
      .from(SMA_ASR_TABLES.attempts)
      .update({ status: "abandoned", completed_at: new Date().toISOString() })
      .eq("id", attemptId)
      .eq("status", "in_progress");
    if (error) throw repositoryError("sma.abandonAttempt", error);
  }

  private async loadAttempt(row: any): Promise<SmaExamAttempt> {
    const { data: answers, error: answerError } = await this.client
      .from(SMA_ASR_TABLES.answers)
      .select("*")
      .eq("attempt_id", row.id)
      .order("submitted_at", { ascending: true });
    if (answerError) throw repositoryError("sma.loadAttempt.answers", answerError);
    const answerIds = (answers || []).map(answer => answer.id);
    const { data: evaluations, error: evaluationError } = answerIds.length === 0
      ? { data: [], error: null }
      : await this.client.from(SMA_ASR_TABLES.evaluations).select("*").in("answer_id", answerIds);
    if (evaluationError) throw repositoryError("sma.loadAttempt.evaluations", evaluationError);
    return mapAttempt(row, (answers || []).map(answer => mapAnswer(answer, (evaluations || []).find(evaluation => evaluation.answer_id === answer.id))));
  }

  async createAttempt(courseId: string, unitId: string, examPackage: SmaExamPackage, profileId: string): Promise<SmaExamAttempt> {
    const active = await this.getActiveAttempt(courseId, unitId, profileId, examPackage.id);
    if (active && active.packageId === examPackage.id) return active;
    const row = {
      id: crypto.randomUUID(),
      course_id: courseId,
      unit_id: unitId,
      package_id: examPackage.id,
      method_id: examPackage.methodId,
      method_version: examPackage.methodVersion,
      profile_id: profileId,
      status: "in_progress",
      interaction_ids: examPackage.interactions.map(interaction => interaction.id),
      current_interaction_index: 0,
      evaluated_coverage_item_ids: []
    };
    const { data, error } = await this.client.from(SMA_ASR_TABLES.attempts).insert(row).select("*").single();
    if (error || !data) throw repositoryError("sma.createAttempt", error);
    return mapAttempt(data, []);
  }

  async saveAnswerAndEvaluation(
    attempt: SmaExamAttempt,
    interaction: SmaExamInteraction,
    responseText: string,
    submissionKey: string,
    evaluation: SmaExamEvaluation
  ): Promise<{ answer: SmaExamAnswer; attempt: SmaExamAttempt }> {
    const existing = attempt.answers.find(answer => answer.interactionId === interaction.id);
    if (existing?.evaluation) return { answer: existing, attempt };
    const answerId = existing?.id || crypto.randomUUID();
    const { error } = await this.client.rpc(SMA_ASR_ATOMIC_RPC, {
      p_attempt_id: attempt.id,
      p_interaction_id: interaction.id,
      p_answer_id: answerId,
      p_submission_key: submissionKey,
      p_response_text: responseText,
      p_evaluation_id: crypto.randomUUID(),
      p_verdict: evaluation.verdict,
      p_score: evaluation.score,
      p_strengths: evaluation.strengths,
      p_gaps: evaluation.gaps,
      p_feedback: evaluation.feedback,
      p_evaluated_coverage_item_ids: evaluation.evaluatedCoverageItemIds,
      p_evaluator_version: evaluation.evaluatorVersion,
      p_model: evaluation.model,
      p_source_fragment_ids: evaluation.sourceFragmentIds,
      p_evaluated_at: evaluation.evaluatedAt
    });
    if (error) throw repositoryError("sma.saveAnswerAndEvaluationAtomic", error);

    const updatedAttempt = await this.getAttempt(attempt.id, attempt.courseId, attempt.unitId);
    if (!updatedAttempt) throw new Error("El intento SMA desapareció después de guardar la evaluación.");
    const answer = updatedAttempt.answers.find(candidate => candidate.interactionId === interaction.id);
    if (!answer?.evaluation) throw new Error("La respuesta SMA no quedó evaluada después del guardado atómico.");
    return { answer, attempt: updatedAttempt };
  }
}
