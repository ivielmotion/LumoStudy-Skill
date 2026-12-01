import dotenv from "dotenv";
dotenv.config({ path: ".env.local" });

import { getCourseRepository } from "../persistence/persistenceGateway";
import { reconstructCourseSRS, mapOutcomeToCourseKnowledgeItemIds } from "../study/srsDomain";
import { SRSCardState } from "../../src/types";

export interface SRSAuditReport {
  courseId: string;
  courseTitle: string;
  totalOutcomesCount: number;
  totalDBStatesCount: number;
  totalExpectedStatesCount: number;
  correctStatesCount: number;
  missingStatesCount: number;
  crossLessonContaminatedStatesCount: number;
  unlinkedOutcomesCount: number;
  correctConceptIds: string[];
  missingConceptIds: string[];
  contaminatedConceptIds: Array<{
    conceptId: string;
    conceptTitle: string;
    actualEvidenceLessons: string[];
    outcomesLessons: string[];
  }>;
  unlinkedOutcomeKeys: string[];
}

export async function runSRSScopeAudit(profileId: string = "default-profile"): Promise<SRSAuditReport> {
  const repo = getCourseRepository();
  const courses = await repo.getCourses();
  if (!courses || courses.length === 0) {
    throw new Error("No se encontraron cursos en la base de datos.");
  }

  const course = courses[0];
  const courseId = course.id;

  const [units, courseKnowledge, studyOutcomes, reviewOutcomes, currentDbStates] = await Promise.all([
    repo.getUnits(courseId),
    repo.getCourseKnowledge(courseId),
    repo.getStudyActivityOutcomes(courseId),
    repo.getReviewActivityOutcomes(courseId),
    repo.getSRSCardStates(courseId, profileId)
  ]);

  const allOutcomes = [...studyOutcomes, ...reviewOutcomes];

  // 1. Reconstrucción determinista en memoria con mapeo estricto (lessonId + lessonKnowledgeItemId)
  const { states: expectedStates } = reconstructCourseSRS(
    courseId,
    profileId,
    allOutcomes,
    courseKnowledge,
    new Date()
  );

  const expectedConceptMap = new Map<string, SRSCardState>();
  for (const st of expectedStates) {
    expectedConceptMap.set(st.courseKnowledgeItemId, st);
  }

  const currentDbConceptMap = new Map<string, SRSCardState>();
  for (const st of currentDbStates) {
    currentDbConceptMap.set(st.courseKnowledgeItemId, st);
  }

  const correctConceptIds: string[] = [];
  const missingConceptIds: string[] = [];
  const contaminatedConceptIds: Array<{
    conceptId: string;
    conceptTitle: string;
    actualEvidenceLessons: string[];
    outcomesLessons: string[];
  }> = [];

  // Comprobar estados en BD vs esperados
  for (const [conceptId, dbState] of currentDbConceptMap.entries()) {
    if (expectedConceptMap.has(conceptId)) {
      correctConceptIds.push(conceptId);
    } else {
      // Estado existente en BD pero que NO debería existir bajo la regla estricta
      const cItem = courseKnowledge.items.find(i => i.id === conceptId);
      const actualEvidenceLessons = cItem?.evidence.map(e => e.lessonId) || [];
      
      // Ver de qué lecciones provinieron los outcomes que tenían ese lessonKnowledgeItemId
      const matchingOutcomesLessons = studyOutcomes
        .filter(o => cItem?.evidence.some(e => o.lessonKnowledgeItemIds?.includes(e.lessonKnowledgeItemId)))
        .map(o => o.lessonId);

      contaminatedConceptIds.push({
        conceptId,
        conceptTitle: cItem?.title || conceptId,
        actualEvidenceLessons,
        outcomesLessons: Array.from(new Set(matchingOutcomesLessons))
      });
    }
  }

  // Comprobar estados esperados que falten en BD
  for (const conceptId of expectedConceptMap.keys()) {
    if (!currentDbConceptMap.has(conceptId)) {
      missingConceptIds.push(conceptId);
    }
  }

  // Comprobar outcomes sin evidencias mapeadas
  const unlinkedOutcomeKeys: string[] = [];
  for (const o of studyOutcomes) {
    const mapped = mapOutcomeToCourseKnowledgeItemIds(o, courseKnowledge);
    if (mapped.length === 0) {
      unlinkedOutcomeKeys.push(o.idempotencyKey);
    }
  }

  return {
    courseId,
    courseTitle: course.title,
    totalOutcomesCount: allOutcomes.length,
    totalDBStatesCount: currentDbStates.length,
    totalExpectedStatesCount: expectedStates.length,
    correctStatesCount: correctConceptIds.length,
    missingStatesCount: missingConceptIds.length,
    crossLessonContaminatedStatesCount: contaminatedConceptIds.length,
    unlinkedOutcomesCount: unlinkedOutcomeKeys.length,
    correctConceptIds,
    missingConceptIds,
    contaminatedConceptIds,
    unlinkedOutcomeKeys
  };
}

async function main() {
  console.log("================================================================================");
  console.log("AUDITORÍA DE SOLO LECTURA: ESTADOS SRS EXISTENTES Y DISCREPANCIAS DE ALCANCE");
  console.log("================================================================================");

  try {
    const report = await runSRSScopeAudit();

    console.log(`\nCurso: ${report.courseTitle} (${report.courseId})`);
    console.log(`Total Outcomes registrados: ${report.totalOutcomesCount}`);
    console.log(`Estados SRS en BD actualmente: ${report.totalDBStatesCount}`);
    console.log(`Estados SRS esperados con alcance estricto: ${report.totalExpectedStatesCount}`);
    console.log(`  - Estados Correctos: ${report.correctStatesCount}`);
    console.log(`  - Estados Faltantes: ${report.missingStatesCount}`);
    console.log(`  - Estados Contaminados por colisión entre lecciones: ${report.crossLessonContaminatedStatesCount}`);
    console.log(`  - Outcomes no vinculados: ${report.unlinkedOutcomesCount}`);

    if (report.contaminatedConceptIds.length > 0) {
      console.log("\n[DISCREPANCIAS DETECTADAS] Conceptos en BD afectados por colisión de IDs:");
      for (const item of report.contaminatedConceptIds) {
        console.log(`  * Concepto: [${item.conceptId}] "${item.conceptTitle}"`);
        console.log(`    - Lecciones con evidencia legítima: ${item.actualEvidenceLessons.join(", ")}`);
        console.log(`    - Lecciones de donde provino el outcome que lo activó: ${item.outcomesLessons.join(", ")}`);
      }
    } else {
      console.log("\n[OK] No se detectaron estados contaminados.");
    }

    console.log("\n================================================================================");
    console.log("AUDITORÍA COMPLETADA (0 ESCRITURAS, 0 MODIFICACIONES EN BASE DE DATOS)");
    console.log("================================================================================");
  } catch (err) {
    console.error("Error durante la auditoría:", err);
    process.exit(1);
  }
}

if (process.argv[1]?.includes("auditSRSScopeDiscrepancies")) {
  main();
}
