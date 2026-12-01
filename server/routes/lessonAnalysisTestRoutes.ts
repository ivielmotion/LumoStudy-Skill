import { Router } from "express";
import { analyzeLesson, getAIProvider, segmentText } from "../knowledge/lessonAnalyzer";

const router = Router();

// New endpoint for lesson analysis testing
router.post("/test/lesson-analysis", async (req, res) => {
  try {
    const { lessonId, fileName, textContent } = req.body;

    if (!textContent || typeof textContent !== "string") {
      return res.status(400).json({
        success: false,
        error: "El campo 'textContent' es obligatorio y debe ser un texto válido."
      });
    }

    const effectiveLessonId = (typeof lessonId === "string" && lessonId.trim() !== "") ? lessonId : "test-lesson";
    const effectiveFileName = (typeof fileName === "string" && fileName.trim() !== "") ? fileName : "test-lesson.txt";
    const testMaterialId = `test-material-${effectiveLessonId}`;

    const sourceFragments = segmentText(
      testMaterialId,
      effectiveLessonId,
      textContent
    );

    const annotatedText = sourceFragments.map(fragment => {
      return `[FRAGMENT_ID: ${fragment.id}]\n${fragment.text}\n[END_FRAGMENT]`;
    }).join("\n\n");

    const sourceMaterials = [
      {
        materialId: testMaterialId,
        fileName: effectiveFileName
      }
    ];

    const validFragmentIds = sourceFragments.map(fragment => fragment.id);

    const provider = getAIProvider();
    const result = await analyzeLesson({
      lessonId: effectiveLessonId,
      fileName: effectiveFileName,
      textContent: annotatedText,
      validFragmentIds,
      sourceMaterials,
      sourceFragments
    }, provider);

    const charactersProcessed = textContent.length;
    const wordCount = textContent.trim().split(/\s+/).length;
    const knowledgeItemCount = result.knowledgeItems.length;

    return res.json({
      success: true,
      analysis: result,
      diagnostics: {
        charactersProcessed,
        wordCount,
        knowledgeItemCount
      }
    });
  } catch (error: any) {
    console.error("Error in lesson-analysis test endpoint:", error);
    return res.status(500).json({
      success: false,
      error: error.message || "Error interno del servidor durante el análisis de la lección."
    });
  }
});

export default router;
