import path from "node:path";
import fs from "node:fs";
import dotenv from "dotenv";
import {
  analyzeLesson,
  getAIProvider,
  segmentText
} from "../knowledge/lessonAnalyzer";
import { annotateFragments } from "../knowledge/lessonDocumentPipeline";

dotenv.config({ path: path.resolve(process.cwd(), ".env.local"), quiet: true });

async function main(): Promise<void> {
  const sourcePath = process.argv[2];
  if (!sourcePath) {
    throw new Error("Uso: tsx server/scripts/runRealLessonAnalysis.ts <ruta-txt>");
  }

  const absolutePath = path.resolve(process.cwd(), sourcePath);
  const textContent = fs.readFileSync(absolutePath, "utf8");
  const fileName = path.basename(absolutePath);
  const lessonId = `quality-${fileName.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;
  const materialId = `${lessonId}-material`;
  const fragments = segmentText(materialId, lessonId, textContent);
  const provider = getAIProvider();
  const result = await analyzeLesson({
    lessonId,
    fileName,
    textContent: annotateFragments(fragments),
    validFragmentIds: fragments.map(fragment => fragment.id),
    sourceMaterials: [{ materialId, fileName }],
    sourceFragments: fragments
  }, provider);

  console.log("REAL_ANALYSIS_RESULT_START");
  if (process.argv.includes("--summary")) {
    console.log(JSON.stringify({
      title: result.title,
      subject: result.subject,
      summary: result.summary,
      knowledgeItemCount: result.knowledgeItems.length,
      knowledgeItems: result.knowledgeItems.map(item => ({
        id: item.id,
        type: item.type,
        title: item.title,
        importance: item.importance,
        sourceRefCount: item.sourceRefs?.length || 0
      }))
    }, null, 2));
  } else {
    console.log(JSON.stringify(result, null, 2));
  }
  console.log("REAL_ANALYSIS_RESULT_END");
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
