import { Router, type RequestHandler } from "express";
import { resolve } from "node:path";
import { CourseMutex } from "../data/coursePersistenceLock";
import { getCourseRepository } from "../persistence/persistenceGateway";
import { createSupabaseServerClient } from "../persistence/supabaseServerClient";
import { SMA_MASTER_AI_TIMEOUT_MS, withSmaAiTimeout } from "../sma/aiExecution";
import { createSmaAsrClient } from "../sma/asrClient";
import { diagnoseSmaEvaluationFailure } from "../sma/evaluationDiagnostics";
import { generateSmaUnitKnowledgeMaster, SMA_MASTER_GENERATOR_VERSION } from "../sma/masterGenerator";
import { SmaMasterRepository } from "../sma/masterRepository";
import { loadSmaSourceBundle } from "../sma/sourceBundle";
import { answerSmaNext, existingSmaNextAttempt, SmaNextConflict, smaNextView, startSmaNext, type SmaNextState } from "./exam";
import { SmaNextInvalidOutput } from "./engine";
import { getSmaNextProvider, SmaNextProviderFailure } from "./provider";
import { SmaNextPreviewStore } from "./previewStore";
import { SmaNextSupabaseStore } from "./supabaseStore";

const router = Router();
const base = "/courses/:courseId/units/:unitId/sma-next";
const store = new SmaNextPreviewStore(resolve(process.env.SMA_NEXT_DATA_DIR || ".sma-next"));

// Prueba de escritorio limitada a un curso y estudiante configurados.
async function getDatabaseStore(courseId: string, unitId: string) {
  if (process.env.SMA_NEXT_DB_COURSE_ID?.trim() !== courseId) return undefined;
  const studentId = process.env.SMA_NEXT_DB_STUDENT_ID?.trim();
  if (!studentId) throw new Error("Falta el estudiante de la prueba de Supabase.");
  const database = new SmaNextSupabaseStore(createSupabaseServerClient(), courseId, unitId, studentId);
  await database.assertMembership();
  return database;
}


function isLoopback(address: string | undefined) {
  return address === "127.0.0.1" || address === "::1" || address === "::ffff:127.0.0.1";
}

function enabled(address: string | undefined) {
  const localMode = process.env.SMA_NEXT_PREVIEW === "1" ||
    (process.env.SMA_NEXT_PREVIEW === undefined && process.env.NODE_ENV !== "production");
  return localMode && isLoopback(address);
}

const gate: RequestHandler = (req, res, next) => {
  if (!enabled(req.socket.remoteAddress)) {
    res.status(404).json({ error: "El SMA de prueba está desactivado." });
    return;
  }
  next();
};

const reportError = (res: Parameters<RequestHandler>[1], error: unknown, stage: string) => {
  if (error instanceof SmaNextConflict) {
    res.status(409).json({ error: error.message });
    return;
  }
  if (error instanceof SmaNextInvalidOutput || error instanceof SmaNextProviderFailure) {
    const category = error instanceof SmaNextInvalidOutput ? "invalid_provider_response" : error.category;
    const providerStatus = error instanceof SmaNextProviderFailure ? error.providerStatus : undefined;
    const messages: Record<string, string> = {
      timeout: "La IA agotó el tiempo de espera.",
      output_limit: "OpenRouter dejó incompleta la respuesta por su límite de salida. Puedes volver a intentar la preparación.",
      provider_http: "OpenRouter rechazó la solicitud.",
      configuration: "Falta configurar la clave de OpenRouter.",
      invalid_provider_response: "La IA devolvió datos que el SMA no pudo verificar.",
    };
    console.warn("[SMA prueba]", { stage: error instanceof SmaNextProviderFailure ? error.stage : stage, category });
    res.status(502).json({
      error: providerStatus === 503 ? "La IA está temporalmente saturada. Puedes volver a intentarlo."
        : providerStatus === 402 ? "OpenRouter no tiene saldo suficiente."
        : providerStatus === 429 ? "La IA alcanzó su límite de uso. Puedes intentarlo más tarde."
        : error instanceof SmaNextInvalidOutput ? error.message : messages[category] || error.message,
      category,
      ...(providerStatus ? { providerStatus } : {})
    });
    return;
  }
  console.warn("[SMA prueba]", { stage, category: "data_or_configuration" });
  res.status(503).json({ error: "No se pudo consultar el material o guardar la operación.", category: "data_or_configuration" });
};

function text(value: unknown, limit: number) {
  return typeof value === "string" && value.length <= limit ? value.trim() : "";
}

async function getUnitSource(courseId: string, unitId: string) {
  const bundle = await loadSmaSourceBundle(getCourseRepository(), courseId, unitId).catch(error => {
    if (error instanceof Error && /no encontrado|no tiene|material listo/i.test(error.message)) {
      throw new SmaNextConflict(error.message);
    }
    throw error;
  });
  return {
    bundle, sourceFingerprint: bundle.sourceFingerprint, unitTitle: bundle.unit.title,
    fragments: new Map(bundle.fragments.map(fragment => [fragment.id, fragment.text]))
  };
}

async function withCurrentSource<T>(courseId: string, unitId: string, fingerprint: string, write: () => Promise<T>) {
  return CourseMutex.run(courseId, async () => {
    const latest = await getUnitSource(courseId, unitId);
    if (latest.sourceFingerprint !== fingerprint) {
      throw new SmaNextConflict("El material cambió durante la operación. Prepara un examen con el material actual.");
    }
    return write();
  });
}

async function getMaster(
  courseId: string, unitId: string, state: SmaNextState,
  bundle: Awaited<ReturnType<typeof getUnitSource>>["bundle"],
  provider: ReturnType<typeof getSmaNextProvider>,
  database?: SmaNextSupabaseStore
) {
  const matches = (master: SmaNextState["master"]) => master?.status === "ready" &&
    master.sourceFingerprint === bundle.sourceFingerprint && master.generatorVersion === SMA_MASTER_GENERATOR_VERSION;
  if (state.master && matches(state.master)) return state.master;
  // El modo de una sola base no necesita consultar el SMA anterior.
  if (!database) {
    const existing = await new SmaMasterRepository(createSmaAsrClient()).getCurrent(courseId, unitId);
    if (existing && matches(existing)) return existing;
  }
  try {
    return await withSmaAiTimeout(
      signal => generateSmaUnitKnowledgeMaster(bundle, 1, { signal, provider: provider.masterProvider }),
      SMA_MASTER_AI_TIMEOUT_MS
    );
  } catch (error) {
    const diagnostic = diagnoseSmaEvaluationFailure(error);
    if (diagnostic.category === "unknown" || diagnostic.category === "invalid_provider_response") {
      throw new SmaNextInvalidOutput("No se pudo preparar un Documento Maestro válido a partir del material de la unidad.");
    }
    throw new SmaNextProviderFailure(diagnostic.category, "master", diagnostic.status);
  }
}

router.get("/sma-next/status", (req, res) => {
  res.json({ enabled: enabled(req.socket.remoteAddress) });
});

router.get(base, gate, async (req, res) => {
  const { courseId, unitId } = req.params;
  try {
    const database = await getDatabaseStore(courseId, unitId);
    const attemptId = text(req.query.attemptId, 80);
    const state = database ? await database.read(attemptId || undefined) : await store.read(courseId, unitId);
    const attempt = attemptId ? state.attempts.find(item => item.id === attemptId) : state.attempts.at(-1);
    if (attemptId && !attempt) {
      res.status(404).json({ error: "Ese intento de prueba no existe." });
      return;
    }
    res.json({ attempt: smaNextView(attempt) });
  } catch (error) {
    reportError(res, error, "workspace");
  }
});

router.post(base + "/prepare", gate, async (req, res) => {
  const { courseId, unitId } = req.params;
  const previousId = text(req.body?.previousId, 80);
  const kind = previousId ? "reinforcement" : "initial";
  try {
    const result = await CourseMutex.run("sma-next:" + courseId + ":" + unitId, async () => {
      const database = await getDatabaseStore(courseId, unitId);
      const state = database ? await database.read() : await store.read(courseId, unitId);
      const source = await getUnitSource(courseId, unitId);
      const active = existingSmaNextAttempt(state, source, kind, previousId);
      if (active) return smaNextView(active);
      const provider = getSmaNextProvider();
      if (database) {
        const existing = await database.getMaster(source.sourceFingerprint, SMA_MASTER_GENERATOR_VERSION);
        let savedMaster = existing;
        if (!savedMaster) {
          const generated = await getMaster(courseId, unitId, state, source.bundle, provider, database);
          savedMaster = await withCurrentSource(courseId, unitId, source.sourceFingerprint, () => database.saveMaster(generated));
        }
        const attempt = await startSmaNext(state, source, savedMaster.master_content, provider.ai, kind, previousId);
        const id = await withCurrentSource(courseId, unitId, source.sourceFingerprint, () =>
          database.createAttempt(savedMaster.id, attempt));
        const saved = (await database.read(id)).attempts[0];
        if (!saved) throw new Error("No se encontró el intento recién guardado.");
        return smaNextView(saved);
      }

      const master = await getMaster(courseId, unitId, state, source.bundle, provider);
      if (state.master?.id !== master.id) {
        state.master = master;
        await withCurrentSource(courseId, unitId, source.sourceFingerprint, () => store.save(courseId, unitId, state));
      }
      const attempt = await startSmaNext(state, source, master, provider.ai, kind, previousId);
      await withCurrentSource(courseId, unitId, source.sourceFingerprint, () => store.save(courseId, unitId, state));
      return smaNextView(attempt);
    });
    res.json({ attempt: result });
  } catch (error) {
    reportError(res, error, kind === "initial" ? "prepare" : "reinforcement");
  }
});

router.post(base + "/answer", gate, async (req, res) => {
  const { courseId, unitId } = req.params;
  const attemptId = text(req.body?.attemptId, 80);
  const questionId = text(req.body?.questionId, 80);
  const submissionId = text(req.body?.submissionId, 80);
  const answer = text(req.body?.answer, 6000);
  if (!attemptId || !questionId || !submissionId || !answer) {
    res.status(400).json({ error: "Completa la respuesta. El límite es de 6.000 caracteres." });
    return;
  }
  try {
    const result = await CourseMutex.run("sma-next:" + courseId + ":" + unitId, async () => {
      const database = await getDatabaseStore(courseId, unitId);
      const state = database ? await database.read(attemptId) : await store.read(courseId, unitId);
      const attempt = state.attempts.find(item => item.id === attemptId);
      if (!attempt) throw new SmaNextConflict("Ese intento de prueba no existe.");
      const fingerprint = attempt.answers.some(saved => saved.submissionId === submissionId)
        ? attempt.sourceFingerprint : (await getUnitSource(courseId, unitId)).sourceFingerprint;
      const changed = await answerSmaNext(attempt, fingerprint, { questionId, submissionId, answer }, () => getSmaNextProvider().ai);
      if (changed && database) {
        await withCurrentSource(courseId, unitId, fingerprint, () => database.saveAnswer(attempt.id, attempt.answers.at(-1)!));
        const saved = (await database.read(attempt.id)).attempts[0];
        if (!saved) throw new Error("No se encontró la respuesta guardada.");
        return smaNextView(saved);
      }
      if (changed) await withCurrentSource(courseId, unitId, fingerprint, () => store.save(courseId, unitId, state));
      return smaNextView(attempt);
    });
    res.json({ attempt: result });
  } catch (error) {
    reportError(res, error, "answer");
  }
});

export default router;
