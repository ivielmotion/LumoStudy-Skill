import { ICourseRepository } from "./courseRepository";
import { ICourseWriteRepository } from "./courseWriteRepository";
import { SupabaseCourseRepository } from "./supabaseCourseRepository";
import { SupabaseCourseWriteRepository } from "./supabaseCourseWriteRepository";
import { createSupabaseServerClient } from "./supabaseServerClient";
import { getPersistenceMode } from "./persistenceMode";
import type { PersistenceMode } from "./persistenceMode";

let courseRepoInstance: ICourseRepository | null = null;
let courseWriteRepoInstance: ICourseWriteRepository | null = null;

export function getCourseRepository(): ICourseRepository {
  if (courseRepoInstance) return courseRepoInstance;

  getPersistenceMode();
  const client = createSupabaseServerClient();
  courseRepoInstance = new SupabaseCourseRepository(client);
  return courseRepoInstance;
}

export function getCourseWriteRepository(): ICourseWriteRepository {
  if (courseWriteRepoInstance) return courseWriteRepoInstance;

  getPersistenceMode();
  const client = createSupabaseServerClient();
  courseWriteRepoInstance = new SupabaseCourseWriteRepository(client);
  return courseWriteRepoInstance;
}

// Helpers asíncronos para resolver la pertenencia de jerarquías en Supabase
export async function getCourseIdForLesson(lessonId: string): Promise<string | undefined> {
  getPersistenceMode();
  const client = createSupabaseServerClient();
  const { data, error } = await client
    .from("lessons")
    .select("course_id")
    .eq("id", lessonId)
    .maybeSingle();
  if (error) throw new Error(`Supabase persistence error during getCourseIdForLesson: ${error.message}`);
  return data?.course_id;
}

export async function getCourseIdForUnit(unitId: string): Promise<string | undefined> {
  getPersistenceMode();
  const client = createSupabaseServerClient();
  const { data, error } = await client
    .from("units")
    .select("course_id")
    .eq("id", unitId)
    .maybeSingle();
  if (error) throw new Error(`Supabase persistence error during getCourseIdForUnit: ${error.message}`);
  return data?.course_id;
}

export async function getCourseIdForMaterial(materialId: string): Promise<string | undefined> {
  getPersistenceMode();
  const client = createSupabaseServerClient();
  const { data, error } = await client
    .from("source_materials")
    .select("course_id")
    .eq("id", materialId)
    .maybeSingle();
  if (error) throw new Error(`Supabase persistence error during getCourseIdForMaterial: ${error.message}`);
  return data?.course_id;
}

export async function getCourseIdForFragment(fragmentId: string): Promise<string | undefined> {
  getPersistenceMode();
  const client = createSupabaseServerClient();
  const { data, error } = await client
    .from("source_fragments")
    .select("material_id")
    .eq("id", fragmentId)
    .maybeSingle();
  if (error) throw new Error(`Supabase persistence error during getCourseIdForFragment: ${error.message}`);
  if (!data) return undefined;
  return getCourseIdForMaterial(data.material_id);
}

export function resetPersistenceGateway(): void {
  courseRepoInstance = null;
  courseWriteRepoInstance = null;
}
export { getPersistenceMode };
export type { PersistenceMode };
