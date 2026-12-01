const RETRY_DELAYS_MS = [150, 350] as const;

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error || "");
}

export function isRetryableSupabaseReadError(error: unknown): boolean {
  const message = errorMessage(error);
  return /jwt[^\n]*future|issued at future|network|fetch failed|timeout|temporarily unavailable|bad gateway|service unavailable/i.test(message);
}

export async function withSupabaseReadRetry<T>(
  operation: () => Promise<T>,
  operationName: string
): Promise<T> {
  let lastError: unknown;

  for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt += 1) {
    try {
      return await operation();
    } catch (error) {
      lastError = error;
      if (!isRetryableSupabaseReadError(error) || attempt === RETRY_DELAYS_MS.length) {
        throw error;
      }

      console.warn(
        `[Supabase] Reintentando lectura ${operationName} (${attempt + 1}/${RETRY_DELAYS_MS.length})`,
        errorMessage(error)
      );
      await new Promise(resolve => setTimeout(resolve, RETRY_DELAYS_MS[attempt]));
    }
  }

  throw lastError instanceof Error ? lastError : new Error(`Falló la lectura Supabase: ${operationName}`);
}

export function createSupabaseReadResilientFetch(): typeof fetch {
  const baseFetch = globalThis.fetch.bind(globalThis);

  return async (input, init) => {
    const requestMethod = init?.method || (typeof input === "object" && input !== null && "method" in input
      ? String((input as Request).method)
      : "GET");
    const method = requestMethod.toUpperCase();
    const canRetry = method === "GET" || method === "HEAD";
    let response: Response | undefined;

    for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt += 1) {
      response = await baseFetch(input, init);
      if (!canRetry || attempt === RETRY_DELAYS_MS.length || response.ok) {
        return response;
      }

      const body = await response.clone().text().catch(() => "");
      const retryable = /jwt[^\n]*future|issued at future|network|fetch failed|timeout|temporarily unavailable|bad gateway|service unavailable/i.test(body);
      if (!retryable) return response;

      console.warn(`[Supabase] Reintentando petición ${method} (${attempt + 1}/${RETRY_DELAYS_MS.length})`);
      await new Promise(resolve => setTimeout(resolve, RETRY_DELAYS_MS[attempt]));
    }

    return response as Response;
  };
}
