import React, { useEffect, useMemo, useRef, useState } from "react";
import { AlertCircle, Bot, CheckCircle2, FileCheck2, Loader2, Send, Sparkles, Volume2 } from "lucide-react";
import {
  SmaExamAttempt,
  SmaExamEvaluation,
  SmaExamPublicInteraction,
  SmaExamPublicPackage,
  SmaExamWorkspace
} from "../../smaExamTypes";
import {
  fetchSmaExamWorkspace,
  prepareSmaExam,
  startSmaExam,
  submitSmaExamAnswer
} from "../../services/smaExamApi";

interface SmaExamViewProps {
  courseId: string;
  unitId: string;
  autoPrepare?: boolean;
}

function scoreText(score: number): string {
  return `${Math.round(score * 100)}/100`;
}

function speakText(text: string): void {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
  window.speechSynthesis.cancel();
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.lang = "es-ES";
  utterance.rate = 0.95;
  window.speechSynthesis.speak(utterance);
}

function Bubble({
  children,
  tone = "normal",
  speakableText,
  label = "Spark.E (Tutor)"
}: {
  children: React.ReactNode;
  tone?: "normal" | "exam" | "error";
  speakableText?: string;
  label?: string;
}) {
  const toneClass = tone === "error"
    ? "border-amber-200 bg-amber-50 text-amber-950"
    : "border-slate-200 bg-slate-50 text-slate-800";

  return (
    <div className="flex items-start gap-3">
      <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-indigo-600 text-white shadow-sm">
        <Bot className="h-4 w-4" />
      </div>
      <div className={`max-w-2xl space-y-2 rounded-2xl rounded-tl-none border p-4 text-xs leading-relaxed shadow-xs sm:p-5 sm:text-sm ${toneClass}`}>
        <div className="flex items-center justify-between gap-2 border-b border-slate-200 pb-1.5 text-[10px] text-slate-400">
          <span className="font-bold">{label}</span>
          <span className="font-mono">{new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</span>
        </div>
        {children}
        {speakableText && (
          <div className="flex items-center justify-end pt-1">
            <button
              type="button"
              onClick={() => speakText(speakableText)}
              className="rounded p-1 text-slate-400 transition-colors hover:text-indigo-600"
              title="Escuchar mensaje"
              aria-label="Escuchar mensaje"
            >
              <Volume2 className="h-3.5 w-3.5" />
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

function ExamPromptBubble({
  prompt,
  promptNumber,
  caseTitle,
  caseNarrative,
  methodName,
  title,
  stimulus,
  choices,
  responseInstruction
}: {
  prompt: string;
  promptNumber: number;
  caseTitle?: string;
  caseNarrative?: string;
  methodName?: string;
  title?: string;
  stimulus?: string;
  choices?: Array<{ id: string; label: string; text: string }>;
  responseInstruction?: string;
}) {
  const speakableText = [caseTitle, caseNarrative, title, stimulus, ...(choices || []).map(choice => `${choice.label}. ${choice.text}`), prompt].filter(Boolean).join(". ");

  return (
    <section className="rounded-3xl border border-indigo-100 bg-white p-5 shadow-sm sm:p-6" aria-label={`Pregunta ${promptNumber}`}>
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
        <span className="rounded-full bg-indigo-50 px-3 py-1 text-xs font-extrabold text-indigo-700">
          Pregunta {promptNumber}
        </span>
        {methodName && <span className="text-[10px] font-bold uppercase tracking-wide text-slate-400">{methodName}</span>}
      </div>

      {caseTitle && (
        <div className="space-y-2">
          <h3 className="font-bold text-slate-900">{caseTitle}</h3>
          <p className="whitespace-pre-wrap leading-6 text-slate-700">{caseNarrative}</p>
        </div>
      )}

      {(title || stimulus) && (
        <div className="space-y-2">
          {title && <h3 className="font-bold text-slate-900">{title}</h3>}
          {stimulus && <p className="whitespace-pre-wrap leading-6 text-slate-700">{stimulus}</p>}
        </div>
      )}

      {choices && choices.length > 0 && (
        <div className="space-y-2">
          {choices.map(choice => (
            <div key={choice.id} className="rounded-xl border border-slate-200 bg-white px-3 py-2.5 leading-5 text-slate-700">
              <span className="mr-1.5 font-extrabold text-indigo-700">{choice.label}.</span>
              {choice.text}
            </div>
          ))}
        </div>
      )}

      <div className="mt-3 space-y-2 border-t border-slate-200 pt-3">
        <p className="text-base font-bold leading-7 text-slate-900">{prompt}</p>
        <p className="text-xs text-slate-500">{responseInstruction || "Responde con tus propias palabras y justifica tu decisión."}</p>
      </div>
      {speakableText && (
        <div className="flex justify-end pt-2">
          <button
            type="button"
            onClick={() => speakText(speakableText)}
            className="rounded p-1 text-slate-400 transition-colors hover:text-indigo-600"
            title="Escuchar pregunta"
            aria-label="Escuchar pregunta"
          >
            <Volume2 className="h-3.5 w-3.5" />
          </button>
        </div>
      )}
    </section>
  );
}

function EvaluationBubble({ evaluation }: { evaluation: SmaExamEvaluation }) {
  const positive = evaluation.score >= 0.7;
  return (
    <section className={`rounded-2xl border p-4 shadow-sm ${positive ? "border-emerald-200 bg-emerald-50/60" : "border-amber-200 bg-amber-50"}`} aria-label="Corrección de la pregunta">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <strong className="text-slate-950">Corrección de esta pregunta</strong>
        <span className={`rounded-full px-2.5 py-1 text-xs font-extrabold ${positive ? "bg-emerald-100 text-emerald-800" : "bg-amber-100 text-amber-800"}`}>
          {scoreText(evaluation.score)} · {evaluation.verdict === "complete" ? "Comprensión sólida" : evaluation.verdict === "partial" ? "Comprensión parcial" : "Necesita revisión"}
        </span>
      </div>
      <div className="space-y-1 text-xs leading-5">
        <p><strong className="text-slate-950">Bien:</strong> {evaluation.strengths}</p>
        <p><strong className="text-slate-950">Falta:</strong> {evaluation.gaps}</p>
        <p><strong className="text-slate-950">Observación:</strong> {evaluation.feedback}</p>
      </div>
    </section>
  );
}

function FinalBubble({ attempt }: { attempt: SmaExamAttempt }) {
  const passed = attempt.finalVerdict === "passed";
  return (
    <section className={`rounded-2xl border p-4 shadow-sm ${passed ? "border-emerald-200 bg-emerald-50/60" : "border-amber-200 bg-amber-50"}`} aria-label="Resultado final del examen">
      <div className="flex items-center gap-2">
        {passed ? <CheckCircle2 className="h-5 w-5 text-emerald-600" /> : <FileCheck2 className="h-5 w-5 text-amber-600" />}
        <strong className="text-slate-950">{passed ? "Dominio demostrado" : "Necesita reforzamiento"}</strong>
      </div>
      <p className="text-sm">Resultado final: <strong className="text-slate-950">{scoreText(attempt.finalScore || 0)}</strong>.</p>
      <p className="text-xs leading-5">El resultado considera la comprensión, la integración y la aplicación de la unidad.</p>
    </section>
  );
}

export const SmaExamView: React.FC<SmaExamViewProps> = ({ courseId, unitId, autoPrepare = false }) => {
  const [workspace, setWorkspace] = useState<SmaExamWorkspace | null>(null);
  const [examPackage, setExamPackage] = useState<SmaExamPublicPackage | null>(null);
  const [attempt, setAttempt] = useState<SmaExamAttempt | null>(null);
  const [responseText, setResponseText] = useState("");
  const [loading, setLoading] = useState(true);
  const [working, setWorking] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastEvaluation, setLastEvaluation] = useState<SmaExamEvaluation | null>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const autoPrepareStartedRef = useRef(false);

  const applyWorkspace = (next: SmaExamWorkspace) => {
    setWorkspace(next);
    setExamPackage(next.package);
    setAttempt(next.package && next.activeAttempt?.packageId === next.package.id ? next.activeAttempt : null);
    setLastEvaluation(null);
  };

  useEffect(() => {
    let active = true;
    setLoading(true);
    fetchSmaExamWorkspace(courseId, unitId)
      .then(next => { if (active) applyWorkspace(next); })
      .catch(err => { if (active) setError(err instanceof Error ? err.message : "No se pudo cargar el examen SMA."); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [courseId, unitId]);

  useEffect(() => {
    if (!autoPrepare || loading || !workspace || attempt || working || autoPrepareStartedRef.current) return;
    autoPrepareStartedRef.current = true;
    void prepareAndStart();
  }, [autoPrepare, loading, workspace, attempt, working]);

  const currentInteraction: SmaExamPublicInteraction | null = useMemo(() => {
    if (!examPackage || !attempt || attempt.status !== "in_progress" || attempt.packageId !== examPackage.id) return null;
    const id = attempt.interactionIds[attempt.currentInteractionIndex];
    return examPackage.interactions.find(interaction => interaction.id === id) || null;
  }, [attempt, examPackage]);

  useEffect(() => {
    if (!currentInteraction) return;
    const frame = window.requestAnimationFrame(() => contentRef.current?.scrollTo({ top: 0, behavior: "auto" }));
    return () => window.cancelAnimationFrame(frame);
  }, [currentInteraction?.id]);

  const prepareAndStart = async () => {
    setWorking(true);
    setError(null);
    try {
      let nextPackage = examPackage;
      if (!nextPackage || nextPackage.status !== "ready" || workspace?.packageStatus !== "ready") {
        await prepareSmaExam(courseId, unitId);
        const nextWorkspace = await fetchSmaExamWorkspace(courseId, unitId);
        applyWorkspace(nextWorkspace);
        nextPackage = nextWorkspace.package;
      }
      if (!nextPackage) throw new Error("No se pudo preparar el caso de la unidad.");
      const result = await startSmaExam(courseId, unitId);
      setExamPackage(result.package);
      setAttempt(result.attempt);
      setLastEvaluation(null);
      setResponseText("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo preparar el examen SMA.");
    } finally {
      setWorking(false);
    }
  };

  const submitAnswer = async () => {
    if (!attempt || !currentInteraction || !responseText.trim() || submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      const result = await submitSmaExamAnswer(
        courseId,
        unitId,
        attempt.id,
        currentInteraction.id,
        responseText.trim(),
        `${attempt.id}:${currentInteraction.id}:${responseText.trim().length}`
      );
      setAttempt(result.attempt);
      setExamPackage(result.package);
      setLastEvaluation(result.evaluation);
      setResponseText("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo corregir la respuesta.");
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="mx-auto max-w-4xl rounded-3xl border border-slate-200 bg-white p-12 text-center">
        <Loader2 className="mx-auto h-8 w-8 animate-spin text-indigo-600" />
        <p className="mt-3 text-sm font-semibold text-slate-600">Cargando el examen SMA…</p>
      </div>
    );
  }

  return (
    <div className="mx-auto flex h-[80vh] max-w-4xl flex-col space-y-4 pb-12 animate-fade-in">
      <div className="shrink-0 rounded-3xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="rounded-2xl border border-indigo-100 bg-indigo-50 p-2.5 text-indigo-600 shadow-xs">
              <Bot className="h-5 w-5" />
            </div>
            <div>
              <h2 className="flex flex-wrap items-center gap-2 text-sm font-bold text-slate-900">
                <span>Tutor Socrático Spark.E</span>
                <span className="rounded-full border border-indigo-100 bg-indigo-50 px-2.5 py-0.5 text-[10px] font-bold text-indigo-700">
                  Examen SMA · Modo examen
                </span>
              </h2>
              <p className="text-xs font-medium text-slate-500">Basado en la unidad “{workspace?.unitTitle || "Examen de la unidad"}”</p>
            </div>
          </div>
        </div>
      </div>

      {error && (
        <div role="alert" className="flex shrink-0 items-start gap-2 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      <div ref={contentRef} className="min-h-0 flex-1 overflow-y-auto rounded-3xl border border-slate-200 bg-slate-50/40 p-5 shadow-sm">
        <div className="space-y-4">
          {!attempt && examPackage?.status === "ready" && (
            <Bubble label="Spark.E (Examen SMA)">
              <strong className="text-slate-900">El examen está preparado.</strong>
              <p className="text-xs leading-5 text-slate-600">Responderás cada caso con tus propias palabras y justificarás tu decisión.</p>
              <button type="button" onClick={() => void prepareAndStart()} disabled={working} className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-extrabold text-white shadow-sm disabled:opacity-60">
                {working ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}Iniciar examen
              </button>
            </Bubble>
          )}

          {!attempt && examPackage?.status !== "ready" && (
            <Bubble label="Spark.E (Examen SMA)">
              <strong className="text-slate-900">Prepara el examen de toda la unidad.</strong>
              <p className="text-xs leading-5 text-slate-600">SMA utilizará todas las lecciones de la unidad y preparará el examen solo cuando lo solicites.</p>
              <button type="button" onClick={() => void prepareAndStart()} disabled={working || !workspace?.canPrepare} className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-extrabold text-white shadow-sm disabled:opacity-60">
                {working ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}Preparar examen
              </button>
              {!workspace?.canPrepare && <p className="text-xs text-amber-700">Todas las lecciones deben tener material listo.</p>}
            </Bubble>
          )}

          {examPackage && attempt && (
            <>
              {attempt.status !== "completed" && (
                <div className="rounded-2xl border border-slate-200 bg-white px-4 py-3" aria-label="Progreso del examen">
                  <div className="flex items-center justify-between gap-3 text-xs font-bold text-slate-600">
                    <span>Pregunta {attempt.currentInteractionIndex + 1} de {examPackage.interactions.length}</span>
                    <span>{Math.min(attempt.answers.length, examPackage.interactions.length)} respondida(s)</span>
                  </div>
                  <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-slate-100">
                    <div className="h-full rounded-full bg-indigo-600 transition-all" style={{ width: `${Math.min(100, (attempt.answers.length / Math.max(1, examPackage.interactions.length)) * 100)}%` }} />
                  </div>
                </div>
              )}
              {lastEvaluation && <EvaluationBubble evaluation={lastEvaluation} />}
              {attempt.status === "completed" ? <FinalBubble attempt={attempt} /> : currentInteraction && (
                <ExamPromptBubble
                  prompt={currentInteraction.prompt}
                  promptNumber={attempt.currentInteractionIndex + 1}
                  caseTitle={attempt.currentInteractionIndex === 0 ? examPackage.caseTitle : undefined}
                  caseNarrative={attempt.currentInteractionIndex === 0 ? examPackage.caseNarrative : undefined}
                  methodName={attempt.currentInteractionIndex === 0 ? examPackage.methodName : undefined}
                  title={currentInteraction.title}
                  stimulus={currentInteraction.stimulus}
                  choices={currentInteraction.choices}
                  responseInstruction={currentInteraction.responseInstruction}
                />
              )}
            </>
          )}
        </div>
      </div>

      {attempt && attempt.status !== "completed" && currentInteraction && (
        <div className="flex shrink-0 items-center gap-2 rounded-2xl border border-slate-200 bg-white p-2 shadow-sm">
          <span className="sr-only">Respuesta para la pregunta {attempt.currentInteractionIndex + 1}</span>
          <textarea
            value={responseText}
            onChange={event => setResponseText(event.target.value)}
            disabled={submitting}
            rows={1}
            className="min-h-[46px] flex-1 resize-none rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-xs text-slate-800 outline-none transition-all placeholder:text-slate-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500 sm:text-sm"
            placeholder="Escribe tu respuesta..."
            aria-label="Respuesta del examen SMA"
          />
          <button type="button" onClick={() => void submitAnswer()} disabled={submitting || !responseText.trim()} className="rounded-xl bg-indigo-600 p-3 text-white shadow-md shadow-indigo-200 transition-all hover:bg-indigo-700 disabled:opacity-50" aria-label="Enviar respuesta">
            {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
          </button>
        </div>
      )}
    </div>
  );
};
