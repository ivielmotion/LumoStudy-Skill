import { useEffect, useState } from "react";
import { SmaNextExam } from "./SmaNextExam";
import { fetchSmaNextStatus } from "../../services/smaNextApi";

interface Props { courseId: string; unitId: string }

export function SmaExamEntry(props: Props) {
  const [availability, setAvailability] = useState<"loading" | "ready" | "disabled" | "error">("loading");
  const [check, setCheck] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setAvailability("loading");
    fetchSmaNextStatus(controller.signal).then(({ enabled }) => {
      if (!controller.signal.aborted) setAvailability(enabled ? "ready" : "disabled");
    }).catch(() => {
      if (!controller.signal.aborted) setAvailability("error");
    });
    return () => controller.abort();
  }, [check]);

  if (availability === "loading") return <p role="status">Cargando examen…</p>;
  if (availability === "disabled") {
    return <p role="status">El examen SMA está disponible en la aplicación de escritorio configurada para el curso.</p>;
  }
  if (availability === "error") {
    return <div role="alert" className="space-y-2">
      <p>No se pudo consultar la disponibilidad del examen.</p>
      <button type="button" className="font-semibold text-indigo-700" onClick={() => setCheck(value => value + 1)}>
        Reintentar
      </button>
    </div>;
  }
  return (
    <div key={JSON.stringify([props.courseId, props.unitId])}>
      <SmaNextExam {...props} />
    </div>
  );
}
