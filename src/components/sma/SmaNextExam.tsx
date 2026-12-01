import { Bot, Send } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import type { SmaNextView } from "../../smaNextTypes";
import { smaNextApi } from "../../services/smaNextApi";

interface Props { courseId: string; unitId: string }
const button = "rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50";

function ExamMessage({ label, children }: { label: string; children: ReactNode }) {
  return (
    <section className="flex items-start gap-3" aria-label={label}>
      <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-indigo-600 text-white">
        <Bot className="h-4 w-4" aria-hidden="true" />
      </div>
      <div className="min-w-0 max-w-2xl space-y-2 rounded-2xl rounded-tl-none border border-slate-200 bg-white p-4 text-sm leading-relaxed shadow-sm sm:p-5">
        <h3 className="font-semibold text-indigo-700">{label}</h3>
        {children}
      </div>
    </section>
  );
}

export function SmaNextExam({ courseId, unitId }: Props) {
  const api = smaNextApi(courseId, unitId);
  const [attempt, setAttempt] = useState<SmaNextView | null>(null);
  const [draft, setDraft] = useState("");
  const [lastSent, setLastSent] = useState("");
  const [busy, setBusy] = useState("Cargando examen…");
  const [error, setError] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [reload, setReload] = useState(0);
  const submission = useRef<{ text: string; key: string } | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    setError("");
    setBusy("Cargando examen…");
    smaNextApi(courseId, unitId).load(controller.signal).then(({ attempt }) => {
      if (controller.signal.aborted) return;
      setAttempt(attempt);
      setLoaded(true);
    }).catch(error => {
      if (!controller.signal.aborted) setError(error.message);
    }).finally(() => {
      if (!controller.signal.aborted) setBusy("");
    });
    return () => controller.abort();
  }, [courseId, unitId, reload]);

  async function run(label: string, task: () => Promise<{ attempt: SmaNextView }>, answer = "") {
    if (busy) return;
    setError("");
    setBusy(label);
    try {
      const result = await task();
      setAttempt(result.attempt);
      setLastSent(answer);
      setDraft("");
      submission.current = null;
    } catch (error) {
      setError(error instanceof Error ? error.message : "No se pudo completar la operación.");
    } finally {
      setBusy("");
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!attempt?.question || !draft.trim() || busy) return;
    const answer = draft.trim();
    if (submission.current?.text !== answer) submission.current = { text: answer, key: crypto.randomUUID() };
    const { id: questionId } = attempt.question;
    const submissionId = submission.current.key;
    void run("Corrigiendo respuesta…", () => api.answer({ attemptId: attempt.id, questionId, submissionId, answer }), answer);
  }

  const questionTitle = attempt?.question ? `Pregunta ${attempt.answered + 1} de ${attempt.questionCount}` : "";
  return (
    <section aria-label="Examen SMA" className="mx-auto flex max-w-4xl flex-col gap-4 sm:min-h-[65vh]">
      <header className="flex items-center gap-3 rounded-3xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
        <div className="rounded-2xl bg-indigo-50 p-2.5 text-indigo-600">
          <Bot className="h-5 w-5" aria-hidden="true" />
        </div>
        <div>
          <h2 className="font-bold text-slate-900">{attempt?.kind === "reinforcement" ? "Examen de refuerzo" : "Examen de la unidad"}</h2>
          {attempt && <p className="text-sm text-slate-600">{attempt.unitTitle}</p>}
        </div>
      </header>
      <div className="flex-1 space-y-4 rounded-3xl border border-slate-200 bg-slate-50/60 p-4 shadow-sm sm:p-5">
        {busy && <p role="status" className="text-sm text-slate-600">{busy}</p>}
        {error && <p role="alert" className="rounded-xl bg-rose-50 p-3 text-sm text-rose-800">{error}</p>}
        {!loaded && !busy && <button className={button} onClick={() => setReload(value => value + 1)}>Reintentar carga</button>}
        {loaded && !attempt && (
          <ExamMessage label="Preparación">
            <p className="text-slate-700">El examen abarca las lecciones de esta unidad.</p>
            <button type="button" className={button} disabled={!!busy} onClick={() =>
              void run("Preparando preguntas…", () => api.prepare({}))
            }>Preparar examen</button>
          </ExamMessage>
        )}
        {lastSent && (
          <section aria-label="Respuesta enviada" className="ml-auto max-w-2xl rounded-2xl rounded-tr-none bg-indigo-100 p-4 text-sm text-indigo-950">
            <h3 className="mb-1 font-semibold">Respuesta enviada</h3>
            <p className="whitespace-pre-wrap break-words">{lastSent}</p>
          </section>
        )}
        {attempt?.lastResult && (
          <div aria-live="polite">
            <ExamMessage label={`Última respuesta · ${attempt.lastResult.score}/100`}>
              <ul className="list-disc space-y-1 pl-5 text-slate-700">
                {attempt.lastResult.feedback.map((line, index) => <li key={index}>{line}</li>)}
              </ul>
            </ExamMessage>
          </div>
        )}
        {attempt?.question && (
          <ExamMessage label={questionTitle}>
            <p className="whitespace-pre-wrap text-base text-slate-900">{attempt.question.prompt}</p>
          </ExamMessage>
        )}
        {attempt && !attempt.question && (
          <ExamMessage label={`Resultado final · ${attempt.score}/100`}>
            <p className="text-slate-700">{attempt.demonstrated.length} objetivos demostrados · {attempt.pending.length} pendientes</p>
            {attempt.pending.length > 0 && (
              <ul className="list-disc space-y-1 pl-5">
                {attempt.pending.map(item => <li key={item.id}>{item.label}</li>)}
              </ul>
            )}
            <button className={button} disabled={!!busy} onClick={() => void run(
              attempt.pending.length ? "Preparando refuerzo…" : "Preparando preguntas…",
              () => api.prepare(attempt.pending.length ? { previousId: attempt.id } : {})
            )}>{attempt.pending.length ? "Preparar examen de refuerzo" : "Preparar otro examen"}</button>
            {error && attempt.pending.length > 0 && (
              <button type="button" className="ml-3 text-sm font-semibold text-indigo-700" disabled={!!busy}
                onClick={() => void run("Preparando preguntas…", () => api.prepare({}))}>
                Preparar examen con el material actual
              </button>
            )}
          </ExamMessage>
        )}
      </div>
      {attempt?.question && (
        <form onSubmit={submit} className="space-y-3 rounded-3xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
          <label htmlFor="sma-next-answer" className="block text-sm font-medium">Tu respuesta</label>
          <textarea id="sma-next-answer" rows={3} maxLength={6000} value={draft} disabled={!!busy}
            onChange={event => setDraft(event.target.value)}
            className="block w-full rounded-xl border border-slate-300 p-3 text-sm" />
          <div className="flex flex-wrap justify-end gap-3">
            {error && <button type="button" className="text-sm font-semibold text-indigo-700" disabled={!!busy}
              onClick={() => void run("Comprobando el material…", () => api.prepare({}))}>
              Comprobar si hay material nuevo
            </button>}
            <button type="submit" className={`inline-flex items-center gap-2 ${button}`} disabled={!!busy || !draft.trim()}>
              <Send className="h-4 w-4" aria-hidden="true" />
              Enviar respuesta
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
