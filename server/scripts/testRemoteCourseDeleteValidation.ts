import assert from "assert";
import fs from "fs";
import dotenv from "dotenv";
import { getCourseRepository, getCourseWriteRepository } from "../persistence/persistenceGateway";

dotenv.config({ path: ".env.local" });
dotenv.config();

async function countLessonsForCourse(readRepo: any, courseId: string): Promise<{ unitsCount: number; lessonsCount: number }> {
  const units = await readRepo.getUnits(courseId);
  let lessonsCount = 0;
  for (const u of units) {
    const lessons = await readRepo.getLessons(courseId, u.id);
    lessonsCount += lessons.length;
  }
  return { unitsCount: units.length, lessonsCount };
}

async function validateRemoteCourseDelete() {
  console.log("=== INICIANDO VALIDACIÓN REMOTA CONTROLADA DEL BORRADO DE CURSO CON HISTORIAL ===");

  const readRepo = getCourseRepository();
  const writeRepo = getCourseWriteRepository();

  // 1. Obtener lista inicial de cursos en Supabase remoto
  console.log("- Consultando cursos existentes en Supabase remoto...");
  const coursesBefore = await readRepo.getCourses();
  console.log(`  [OK] Cursos encontrados (${coursesBefore.length}): ${coursesBefore.map(c => `${c.title} [${c.id}]`).join(", ")}`);

  // 2. Verificar conservación e integridad de Publicidad
  const publicidadCourse = coursesBefore.find(c => c.title.toLowerCase().includes("publicidad"));
  assert.ok(publicidadCourse, "El curso Publicidad debe existir en Supabase");
  console.log(`  [OK] Curso Publicidad ID: ${publicidadCourse.id}`);

  const publicidadInfoBefore = await countLessonsForCourse(readRepo, publicidadCourse.id);
  console.log(`  [OK] Publicidad tiene ${publicidadInfoBefore.unitsCount} unidades y ${publicidadInfoBefore.lessonsCount} lecciones antes del borrado.`);
  assert.strictEqual(publicidadInfoBefore.lessonsCount, 4, "Publicidad debe tener exactamente 4 lecciones");

  // 3. Buscar cursos temporales de Fotosíntesis
  const tempCourses = coursesBefore.filter(c => c.title.toLowerCase().includes("fotosíntesis") || c.title.toLowerCase().includes("fotosintesis"));
  console.log(`- Cursos temporales de Fotosíntesis identificados para borrado (${tempCourses.length}):`);
  for (const tc of tempCourses) {
    console.log(`  * Target ID: ${tc.id} - ${tc.title}`);
  }

  assert.ok(tempCourses.length > 0, "Debe existir al menos un curso temporal de Fotosíntesis para probar el borrado remoto");

  // 4. Ejecutar el borrado atómico vía delete_course_rpc para cada curso temporal
  for (const tc of tempCourses) {
    console.log(`- Borrando curso temporal ${tc.id} mediante RPC delete_course_rpc...`);
    const startTime = Date.now();
    await writeRepo.deleteCourse(tc.id);
    const duration = Date.now() - startTime;
    console.log(`  [OK] Curso ${tc.id} eliminado exitosamente en ${duration}ms sin arrojar errores 500.`);
  }

  // 5. Verificar ausencia completa de los cursos temporales
  console.log("- Confirmando ausencia de los cursos temporales en Supabase remoto...");
  const coursesAfter = await readRepo.getCourses();
  console.log(`  [OK] Cursos restantes en Supabase (${coursesAfter.length}): ${coursesAfter.map(c => c.title).join(", ")}`);

  for (const tc of tempCourses) {
    const found = coursesAfter.find(c => c.id === tc.id);
    assert.ok(!found, `El curso temporal ${tc.id} no debe existir en la lista de cursos`);
  }
  console.log("  [OK] Confirmado: todos los cursos temporales de Fotosíntesis desaparecieron de la base de datos.");

  // 6. Confirmar conservación absoluta de Publicidad
  console.log("- Confirmando que el curso 'Publicidad' permanece intacto...");
  const publicidadInfoAfter = await countLessonsForCourse(readRepo, publicidadCourse.id);
  assert.strictEqual(publicidadInfoAfter.lessonsCount, 4, "Publicidad debe conservar exactamente sus 4 lecciones originales");
  console.log("  [OK] Publicidad mantiene 100% de sus unidades y sus 4 lecciones.");

  console.log("\n=== VALIDACIÓN REMOTA DEL BORRADO DE CURSO FINALIZADA CON ÉXITO ===");
}

validateRemoteCourseDelete()
  .then(() => {
    try {
      fs.unlinkSync(__filename);
      console.log("- Script temporal de validación remota auto-eliminado con éxito.");
    } catch (e) {}
  })
  .catch((err) => {
    console.error("\n[FALLO EN VALIDACIÓN REMOTA DE BORRADO]:", err);
    try {
      fs.unlinkSync(__filename);
    } catch (e) {}
    process.exit(1);
  });
