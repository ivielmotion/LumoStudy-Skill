/** Límite de espera para que el examen no quede bloqueado si un proveedor no responde. */
export const SMA_AI_TIMEOUT_MS = 120_000;

/**
 * La copia del laboratorio deja más margen para una generación completa: el
 * proveedor puede tardar al construir varias preguntas sin cambiar el número
 * de llamadas ni permitir reintentos automáticos.
 */
export const SMA_EXAM_GENERATION_TIMEOUT_MS = 300_000;

/** La evaluación de una respuesta puede tardar algo más que una carga normal. */
export const SMA_EVALUATION_TIMEOUT_MS = 150_000;

/**
 * La creación inicial del Documento Maestro analiza toda la unidad y ocurre
 * una sola vez mientras sus fuentes no cambien. Tiene un margen propio para
 * no cortar una respuesta válida por usar el límite breve de preguntas.
 */
export const SMA_MASTER_AI_TIMEOUT_MS = 300_000;

export async function withSmaAiTimeout<T>(
  task: (signal: AbortSignal) => Promise<T>,
  timeoutMs = SMA_AI_TIMEOUT_MS
): Promise<T> {
  const controller = new AbortController();
  let timeoutHandle: ReturnType<typeof setTimeout>;
  const timeout = new Promise<never>((_, reject) => {
    timeoutHandle = setTimeout(() => {
      controller.abort();
      reject(new Error("El proveedor de IA no respondió dentro del tiempo permitido. No se guardó ningún examen incompleto."));
    }, timeoutMs);
  });
  try {
    return await Promise.race([task(controller.signal), timeout]);
  } catch (error) {
    if (controller.signal.aborted) {
      throw new Error("El proveedor de IA no respondió dentro del tiempo permitido. No se guardó ningún examen incompleto.");
    }
    throw error;
  } finally {
    clearTimeout(timeoutHandle!);
  }
}
