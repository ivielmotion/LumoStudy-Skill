import { getActiveModel, getActiveProvider } from "../knowledge/modelConfig";
import { AIProviderRequestError } from "../knowledge/aiProviderRuntime";

export type SmaEvaluationFailureCategory =
  | "timeout"
  | "output_limit"
  | "provider_http"
  | "invalid_provider_response"
  | "configuration"
  | "unknown";

export interface SmaEvaluationDiagnostic {
  category: SmaEvaluationFailureCategory;
  status?: number;
  userMessage: string;
}

export class SmaEvaluationDiagnosticError extends Error {
  constructor(public readonly diagnostic: SmaEvaluationDiagnostic) {
    super(diagnostic.userMessage);
    this.name = "SmaEvaluationDiagnosticError";
  }
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error || "");
}

function numericStatus(error: unknown): number | undefined {
  const status = error && typeof error === "object" && "status" in error
    ? (error as { status?: unknown }).status
    : undefined;
  return typeof status === "number" && Number.isFinite(status) ? status : undefined;
}

function statusFromMessage(message: string): number | undefined {
  const match = message.match(/estado\s+(\d{3})/i);
  return match ? Number(match[1]) : undefined;
}

export function diagnoseSmaEvaluationFailure(error: unknown): SmaEvaluationDiagnostic {
  if (error instanceof SmaEvaluationDiagnosticError) return error.diagnostic;

  if (error instanceof AIProviderRequestError && error.outputTruncated) {
    return {
      category: "output_limit",
      userMessage: "La IA alcanzó el límite de salida y dejó incompleta la operación."
    };
  }

  const message = errorText(error).toLowerCase();
  const status = numericStatus(error) ?? statusFromMessage(message);
  if (
    message.includes("tiempo permitido") ||
    message.includes("tardó demasiado") ||
    message.includes("timeout") ||
    message.includes("aborterror") ||
    message.includes("aborted")
  ) {
    return {
      category: "timeout",
      userMessage: "La evaluación tardó demasiado y no terminó. La respuesta no se guardó."
    };
  }
  if (status !== undefined || message.includes("http ") || message.includes("rechazó la evaluación")) {
    return {
      category: "provider_http",
      status,
      userMessage: status
        ? `El proveedor de IA rechazó la evaluación (estado ${status}). La respuesta no se guardó.`
        : "El proveedor de IA rechazó la evaluación. La respuesta no se guardó."
    };
  }
  if (
    message.includes("no devolvió json") ||
    message.includes("no devolvió criterios") ||
    message.includes("corrección llegó incompleta") ||
    message.includes("no contiene todos los criterios") ||
    message.includes("formato") ||
    message.includes("respuesta inválida")
  ) {
    return {
      category: "invalid_provider_response",
      userMessage: "El proveedor respondió, pero el formato de la evaluación no era válido. La respuesta no se guardó."
    };
  }
  if (
    message.includes("no configurada") ||
    message.includes("no está configurada") ||
    message.includes("api_key")
  ) {
    return {
      category: "configuration",
      userMessage: "La evaluación no está configurada. La respuesta no se guardó."
    };
  }
  return {
    category: "unknown",
    userMessage: "La evaluación encontró un error no identificado. La respuesta no se guardó."
  };
}

export function logSmaEvaluationFailure(
  diagnostic: SmaEvaluationDiagnostic,
  elapsedMs: number
): void {
  const entry = {
    stage: "answer_evaluation",
    category: diagnostic.category,
    provider: getActiveProvider(),
    model: getActiveModel(),
    ...(diagnostic.status === undefined ? {} : { status: diagnostic.status }),
    elapsedMs
  };
  console.warn("[SMA evaluación] Fallo", JSON.stringify(entry));
}
