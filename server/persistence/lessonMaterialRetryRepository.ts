import { createSupabaseServerClient } from "./supabaseServerClient";

export async function claimFailedLessonMaterial(courseId: string, lessonId: string, materialId: string): Promise<boolean> {
  const { data, error } = await createSupabaseServerClient().from("source_materials").update({ status: "processing" })
    .eq("course_id", courseId).eq("lesson_id", lessonId).eq("id", materialId).eq("status", "error")
    .select("id").maybeSingle();
  if (error) throw new Error("No se pudo reservar el material para reintentar.");
  return !!data;
}
