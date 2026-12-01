import { RotateCw } from "lucide-react";

export function MaterialRetryButton({ onRetry, disabled = false }: {
  onRetry: () => Promise<void>;
  disabled?: boolean;
}) {
  return (
    <button type="button" disabled={disabled}
      onClick={event => { event.stopPropagation(); void onRetry(); }}
      className="inline-flex items-center gap-1 rounded border border-indigo-200 bg-indigo-50 px-2 py-1 text-[10px] font-semibold text-indigo-700 hover:bg-indigo-100 disabled:opacity-50"
      title="Reintentar con el TXT guardado">
      <RotateCw className="h-3 w-3" />
      Reintentar
    </button>
  );
}
