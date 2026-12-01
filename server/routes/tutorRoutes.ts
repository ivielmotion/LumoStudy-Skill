import { Router } from "express";
import { getAIProvider } from "../knowledge/lessonAnalyzer";
import { AIProviderRequestError } from "../knowledge/aiProviderRuntime";
import { getCourseRepository } from "../persistence/persistenceGateway";
import { aggregatePracticeByHierarchy, projectPracticeToMastery } from "../study/masteryDomain";
import { buildTutorStudyContext, compactTutorStudyContext, parseTutorStudyContextRequest, validateTutorCitations, isPackageFingerprintValid } from "../study/tutorContext";
import { TutorStudyContext, StudyPackage } from "../../src/types";
import { getLessonContextAndFingerprint } from "./courseStudySupport";

const TUTOR_TIMEOUT_MS = 180_000;

const TUTOR_RESPONSE_SCHEMA = {
  type: "object",
  properties: {
    reply: { type: "string" },
    citations: {
      type: "array",
      items: {
        type: "object",
        properties: {
          quote: { type: "string" },
          section: { type: "string" },
          courseKnowledgeItemIds: {
            type: "array",
            items: { type: "string" }
          }
        },
        required: ["quote", "section"]
      }
    },
    suggestedFollowups: {
      type: "array",
      items: { type: "string" }
    }
  },
  required: ["reply", "citations", "suggestedFollowups"]
};

function getTutorProviderFailure(error: unknown): { status: number; message: string } {
  const status = error instanceof AIProviderRequestError ? error.status : undefined;
  if (status === 402) return { status: 502, message: "OpenRouter no tiene saldo suficiente para el Tutor." };
  if (status === 429) return { status: 429, message: "OpenRouter alcanzó temporalmente su límite de solicitudes." };
  if (status === 401 || status === 403 || (error instanceof Error && error.message.includes("OPENROUTER_API_KEY"))) {
    return { status: 502, message: "El Tutor necesita una clave de OpenRouter válida en el servidor." };
  }
  return { status: 502, message: "OpenRouter no pudo generar la respuesta del Tutor. Inténtalo de nuevo." };
}

const router = Router();

// Endpoint: Interactive Socratic AI Tutor Spark.E Chat
router.post("/tutor/chat", async (req, res) => {
  try {
    const { documentTitle, documentContext, userMessage, explanationMode, history, studyContextRequest } = req.body;

    let structuredContext: TutorStudyContext | undefined = undefined;

    const hasStudyContextRequest = Object.prototype.hasOwnProperty.call(req.body, "studyContextRequest");
    if (hasStudyContextRequest) {
      let parsedRequest;
      try {
        parsedRequest = parseTutorStudyContextRequest(studyContextRequest);
      } catch (err: any) {
        return res.status(400).json({ error: `Petición de contexto malformada: ${err.message}` });
      }

      const { courseId, lessonId, packageId, session } = parsedRequest;
      const courseRepo = getCourseRepository();

      const course = await courseRepo.getCourse(courseId);
      if (!course) {
        return res.status(404).json({ error: `Curso '${courseId}' no encontrado.` });
      }

      const units = await courseRepo.getUnits(courseId);
      let unit = undefined;
      const lessons: any[] = [];

      for (const u of units) {
        const uLessons = await courseRepo.getLessons(courseId, u.id);
        lessons.push(...uLessons);
        if (uLessons.some(l => l.id === lessonId)) {
          unit = u;
        }
      }

      if (!unit) {
        return res.status(404).json({ error: `Lección '${lessonId}' o unidad asociada no encontrada en el curso.` });
      }

      const lesson = lessons.find(l => l.id === lessonId);
      if (!lesson) {
        return res.status(404).json({ error: `Lección '${lessonId}' no encontrada.` });
      }

      const courseKnowledge = await courseRepo.getCourseKnowledge(courseId);
      if (!courseKnowledge) {
        return res.status(404).json({ error: `Conocimientos del curso '${courseId}' no encontrados.` });
      }

      const relations = await courseRepo.getKnowledgeRelations(courseId);
      const outcomes = await courseRepo.getStudyActivityOutcomes(courseId);

      const practice = aggregatePracticeByHierarchy(
        course,
        units,
        lessons,
        courseKnowledge,
        outcomes
      );

      // Si se pasa packageId, buscar el paquete
      let studyPackage: StudyPackage | undefined = undefined;
      if (packageId) {
        studyPackage = await courseRepo.getStudyPackage(courseId, lessonId);
        if (!studyPackage || studyPackage.id !== packageId) {
          return res.status(400).json({ error: `Paquete '${packageId}' no encontrado para la lección '${lessonId}'.` });
        }

        let lessonContext;
        try {
          lessonContext = await getLessonContextAndFingerprint(lessonId);
        } catch (err: any) {
          return res.status(400).json({ error: `Error al obtener el contexto de la lección: ${err.message}` });
        }

        if (lessonContext.courseId !== courseId) {
          return res.status(400).json({ error: `El courseId de la lección '${lessonContext.courseId}' no coincide con el curso solicitado '${courseId}'.` });
        }

        if (!isPackageFingerprintValid(studyPackage, lessonContext.fingerprint)) {
          return res.status(400).json({ error: `El paquete '${packageId}' está desactualizado (el fingerprint de la lección ha cambiado).` });
        }
      }

      // Proyectar snapshots para pasarlo al constructor de contexto estructurado
      const projection = projectPracticeToMastery(courseKnowledge, outcomes);

      try {
        structuredContext = buildTutorStudyContext({
          course,
          unit,
          lesson,
          courseKnowledge,
          relations,
          practice,
          studyPackage,
          session,
          snapshots: projection.snapshots
        });
      } catch (err: any) {
        return res.status(400).json({ error: `Inconsistencia en el contexto: ${err.message}` });
      }
    }

    const modePromptMap = {
      socratic: "Usa un método Socrático pedagógico. Responde a la duda del usuario guiándolo con reflexiones, analogías y preguntas sugeridas sin darle la respuesta servida inmediatamente.",
      simplified: "Explica de forma sumamente didáctica, simple y accesible (nivel ELI5 / principiante), usando metáforas claras e intuitivas.",
      academic: "Aporta una respuesta académica rigurosa de nivel universitario, con estructura formal, precisión técnica y terminología especializada.",
    };

    const modeInstruction = modePromptMap[(explanationMode as keyof typeof modePromptMap) || "socratic"];

    const conversationHistoryStr = (Array.isArray(history) ? history.slice(-6) : [])
      .map((m: any) => `${m?.sender === "user" ? "Estudiante" : "Tutor Spark.E"}: ${String(m?.text ?? "").slice(0, 500)}`)
      .join("\n");

    const tutorInput = structuredContext ? compactTutorStudyContext(structuredContext, String(userMessage ?? "")) : undefined;
    let contextInstructions = "";
    if (tutorInput) {
      contextInstructions = `
INFORMACIÓN DE CONTEXTO ESTRUCTURADO DEL CURSO (Referencia Principal):
Se te proporciona el contexto de estudio actual estructurado del curso en formato JSON:
\`\`\`json
${JSON.stringify(tutorInput)}
\`\`\`

REGLAS ADICIONALES PARA CONTEXTO ESTRUCTURADO:
     1. Utiliza los IDs de "CourseKnowledgeItem" (como "ck-1", etc.) que aparecen en "knowledgeItems" como tu referencia principal de conceptos pedagógicos.
     2. "supportingItems" contiene ejemplos y casos de estudio. Puedes usarlos para explicar mejor, pero no los trates como objetivos del SRS ni como conceptos que deban tener progreso.
     3. Si tu explicación en la respuesta ("reply") hace referencia o utiliza alguno de estos elementos, debes asociar a su respectiva cita ("citations") el campo opcional "courseKnowledgeItemIds" conteniendo una lista con los IDs de CourseKnowledgeItem correspondientes. Si la cita no se relaciona con ningún concepto estructurado, deja ese campo vacío o no lo incluyas.
     4. Ayuda al estudiante a centrarse en los conceptos que aparecen marcados como débiles ("isWeak": true) si son relevantes para la consulta.
`;
    }

    const systemPrompt = `
Eres Spark.E, el tutor de estudio inteligente de LumoStudy AI.
Estás ayudando a un estudiante a dominar el documento titulado: "${documentTitle}".
${contextInstructions}

REGLA DE IDIOMA Y TRADUCCIÓN:
- Responde SIEMPRE en ESPAÑOL fluido, natural y claro.
- Si el documento de estudio original o las preguntas del estudiante están en inglés o contienen fragmentos en otro idioma, explica los conceptos, traduce el contenido y responde íntegramente en ESPAÑOL.

REGLAS DE ACTUACIÓN:
1. ${modeInstruction}
2. BASA TU RESPUESTA ESTRICTAMENTE en el contexto del documento proporcionado. Si la respuesta no está en el texto, indícalo amablemente en español.
3. INCLUYE citas textuales directas entre comillas para respaldar tus explicaciones.
4. Si el estudiante pide un único concepto importante, responde con exactamente un concepto principal y explica por qué es importante. No enumeres otros conceptos.
5. No inventes anécdotas, estudios o ejemplos como si pertenecieran al documento. Las citas deben ser frases literales del material o de los conceptos estructurados recibidos.
6. Responde en un máximo de 180 palabras. Incluye entre una y tres citas breves. Devuelve únicamente el JSON final con la siguiente estructura:
   - "reply": El texto principal de tu respuesta en español.
   - "citations": Un array no vacío de objetos con "quote" (la frase textual citada) y "section" (tema o sección).
   - "suggestedFollowups": Un array con exactamente 3 preguntas de seguimiento relevantes en español que el estudiante podría hacerte a continuación.

CONTEXTO DEL DOCUMENTO DE ESTUDIO:
"""
${String(documentContext || "").slice(0, tutorInput ? 1800 : 6000)}
"""

HISTORIAL RECIENTE DE CHAT:
${conversationHistoryStr}

MENSAJE DEL ESTUDIANTE:
"${userMessage}"
`;

    const signal = AbortSignal.timeout(TUTOR_TIMEOUT_MS);
    const provider = getAIProvider();
    const instruction = "Devuelve únicamente JSON válido y sigue las instrucciones del Tutor Spark.E.";
    let jsonText: string;
    try {
      jsonText = await provider.analyze(systemPrompt, instruction, TUTOR_RESPONSE_SCHEMA, signal, { maxTokens: 4096 });
    } catch (error) {
      signal.throwIfAborted();
      if (!(error instanceof AIProviderRequestError) || !error.outputTruncated) throw error;
      jsonText = await provider.analyze(systemPrompt, instruction + " Usa una sola cita y una explicación breve.",
        TUTOR_RESPONSE_SCHEMA, signal, { maxTokens: 8192, temperature: 0 });
    }
    if (jsonText) {
      const parsed = JSON.parse(jsonText);

      let validatedCitations = parsed.citations || [];
      if (tutorInput) {
        try {
          if (!Array.isArray(parsed.citations) || parsed.citations.length === 0) {
            return res.status(502).json({ error: "Respuesta no trazable del Tutor Spark.E: la respuesta no incluyó ninguna cita del material." });
          }
           validatedCitations = validateTutorCitations(parsed.citations, [
             ...tutorInput.knowledgeItems.map(item => item.id),
             ...tutorInput.supportingItems.map(item => item.id)
           ]);
        } catch (err: any) {
          console.error("Citas inválidas retornadas por el Tutor:", err.message);
          return res.status(502).json({ error: `Respuesta no trazable del Tutor Spark.E: ${err.message}` });
        }
      } else {
        // En flujo antiguo (sin contexto), solo mapeamos de forma limpia
        validatedCitations = (parsed.citations || []).map((cit: any) => ({
          chunkId: cit.chunkId,
          quote: cit.quote,
          section: cit.section,
          courseKnowledgeItemIds: cit.courseKnowledgeItemIds
        }));
      }

      return res.json({
        reply: parsed.reply,
        citations: validatedCitations,
        suggestedFollowups: parsed.suggestedFollowups || [
          "¿Podrías ponerme un ejemplo práctico?",
          "¿Cómo entra esto en un examen?",
          "¿Qué concepto clave se relaciona con esto?",
        ],
      });
    }

    return res.json({
      reply: "He revisado el documento respecto a tu consulta. ¿Deseas que profundicemos en algún apartado específico?",
      citations: [],
      suggestedFollowups: ["¿Puedes darme una analogía?", "¿Cuál es el resumen clave?"],
    });
  } catch (error: any) {
    console.error("Error in tutor chat endpoint:", error);
    if (error?.name === "TimeoutError") {
      return res.status(504).json({ error: "El Tutor tardó demasiado en responder. Inténtalo de nuevo." });
    }
    const providerFailure = getTutorProviderFailure(error);
    return res.status(providerFailure.status).json({ error: providerFailure.message });
  }
});

export default router;
