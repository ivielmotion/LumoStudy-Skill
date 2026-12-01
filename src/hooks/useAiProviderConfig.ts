import { useEffect, useState } from "react";
import { fetchActiveModel } from "../services/api";

export function useAiProviderConfig() {
  const [aiConfigured, setAiConfigured] = useState<boolean | null>(null);

  useEffect(() => {
    let mounted = true;
    fetchActiveModel()
      .then(data => { if (mounted) setAiConfigured(data.configured); })
      .catch(() => { if (mounted) setAiConfigured(null); });
    return () => { mounted = false; };
  }, []);

  return aiConfigured;
}
