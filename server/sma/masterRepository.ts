import { SupabaseClient } from "@supabase/supabase-js";
import { SmaUnitKnowledgeMaster } from "../../src/smaExamTypes";
import { SMA_ASR_TABLES } from "./asrTables";

function asArray<T>(value: unknown): T[] {
  return Array.isArray(value) ? value as T[] : [];
}

function repositoryError(operation: string, error: { message?: string } | null | undefined): Error {
  return new Error(`Supabase persistence error during ${operation}: ${error?.message || "error desconocido"}`);
}

function mapMaster(row: any): SmaUnitKnowledgeMaster {
  return {
    id: row.id,
    courseId: row.course_id,
    unitId: row.unit_id,
    version: Number(row.version),
    generatorVersion: row.generator_version,
    provider: row.provider,
    model: row.model,
    sourceFingerprint: row.source_fingerprint,
    status: row.status,
    generatedAt: row.generated_at,
    updatedAt: row.updated_at,
    includedLessonIds: asArray<string>(row.included_lesson_ids),
    concepts: asArray(row.concepts),
    bridges: asArray(row.bridges),
    antipatterns: asArray(row.antipatterns),
    rubric: row.rubric,
    transferContexts: asArray(row.transfer_contexts),
    coverage: row.coverage,
    sourceFragmentOverlapHashes: row.source_fragment_overlap_hashes || undefined,
    isCurrent: Boolean(row.is_current),
    errorMessage: row.error_message || undefined
  };
}

export class SmaMasterRepository {
  constructor(private readonly client: SupabaseClient) {}

  async getCurrent(courseId: string, unitId: string): Promise<SmaUnitKnowledgeMaster | null> {
    const { data, error } = await this.client
      .from(SMA_ASR_TABLES.masters)
      .select("*")
      .eq("course_id", courseId)
      .eq("unit_id", unitId)
      .eq("is_current", true)
      .maybeSingle();
    if (error) throw repositoryError("sma.master.getCurrent", error);
    return data ? mapMaster(data) : null;
  }

  async getById(id: string, courseId: string, unitId: string): Promise<SmaUnitKnowledgeMaster | null> {
    const { data, error } = await this.client
      .from(SMA_ASR_TABLES.masters)
      .select("*")
      .eq("id", id)
      .eq("course_id", courseId)
      .eq("unit_id", unitId)
      .maybeSingle();
    if (error) throw repositoryError("sma.master.getById", error);
    return data ? mapMaster(data) : null;
  }

  async getLatestVersion(courseId: string, unitId: string): Promise<number> {
    const { data, error } = await this.client
      .from(SMA_ASR_TABLES.masters)
      .select("version")
      .eq("course_id", courseId)
      .eq("unit_id", unitId)
      .order("version", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) throw repositoryError("sma.master.getLatestVersion", error);
    return data ? Number(data.version) : 0;
  }

  async save(master: SmaUnitKnowledgeMaster): Promise<SmaUnitKnowledgeMaster> {
    const previousCurrent = await this.getCurrent(master.courseId, master.unitId);
    const row = {
      id: master.id,
      course_id: master.courseId,
      unit_id: master.unitId,
      version: master.version,
      generator_version: master.generatorVersion,
      provider: master.provider,
      model: master.model,
      source_fingerprint: master.sourceFingerprint,
      status: master.status,
      generated_at: master.generatedAt,
      updated_at: master.updatedAt,
      error_message: master.errorMessage || null,
      included_lesson_ids: master.includedLessonIds,
      concepts: master.concepts,
      bridges: master.bridges,
      antipatterns: master.antipatterns,
      rubric: master.rubric,
      transfer_contexts: master.transferContexts,
      coverage: master.coverage,
      source_fragment_overlap_hashes: master.sourceFragmentOverlapHashes || {},
      is_current: false
    };
    const { error: insertError } = await this.client.from(SMA_ASR_TABLES.masters).insert(row);
    if (insertError) throw repositoryError("sma.master.save.insert", insertError);
    try {
      const { error: closeError } = await this.client
        .from(SMA_ASR_TABLES.masters)
        .update({ is_current: false })
        .eq("course_id", master.courseId)
        .eq("unit_id", master.unitId)
        .eq("is_current", true);
      if (closeError) throw repositoryError("sma.master.save.closePrevious", closeError);
      const { error: activateError } = await this.client.from(SMA_ASR_TABLES.masters).update({ is_current: true }).eq("id", master.id);
      if (activateError) throw repositoryError("sma.master.save.activate", activateError);
    } catch (error) {
      await this.client.from(SMA_ASR_TABLES.masters).delete().eq("id", master.id);
      if (previousCurrent) {
        await this.client
          .from(SMA_ASR_TABLES.masters)
          .update({ is_current: true })
          .eq("id", previousCurrent.id);
      }
      throw error;
    }
    return { ...master, isCurrent: true };
  }

  async rollbackFailedSave(master: SmaUnitKnowledgeMaster, previousCurrent: SmaUnitKnowledgeMaster | null): Promise<void> {
    const { error: deleteError } = await this.client
      .from(SMA_ASR_TABLES.masters)
      .delete()
      .eq("id", master.id)
      .eq("course_id", master.courseId)
      .eq("unit_id", master.unitId)
      .eq("is_current", true);
    if (deleteError) throw repositoryError("sma.master.rollback.delete", deleteError);
    if (!previousCurrent) return;
    const { error: restoreError } = await this.client
      .from(SMA_ASR_TABLES.masters)
      .update({ is_current: true })
      .eq("id", previousCurrent.id)
      .eq("course_id", previousCurrent.courseId)
      .eq("unit_id", previousCurrent.unitId);
    if (restoreError) throw repositoryError("sma.master.rollback.restore", restoreError);
  }
}
