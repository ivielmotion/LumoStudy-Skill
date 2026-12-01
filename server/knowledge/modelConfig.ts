import { AI_MODEL, AI_PROVIDER } from "../../src/config/aiProviderConfig";

export function getActiveModel(): typeof AI_MODEL {
  return AI_MODEL;
}

export function getActiveProvider(): typeof AI_PROVIDER {
  return AI_PROVIDER;
}

export function isAiConfigured(): boolean {
  return Boolean(process.env.OPENROUTER_API_KEY?.trim());
}
