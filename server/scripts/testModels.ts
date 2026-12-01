import assert from "node:assert/strict";
import { generateStructuredJson } from "../knowledge/aiProviderRuntime";
import { getActiveModel, isAiConfigured } from "../knowledge/modelConfig";

if (!isAiConfigured()) {
  console.error("OPENROUTER_API_KEY no configurada.");
  process.exitCode = 1;
} else {
  try {
    const output = await generateStructuredJson({
      prompt: 'Devuelve un objeto JSON con el campo "ok" en true.',
      schema: { type: "object", properties: { ok: { type: "boolean" } }, required: ["ok"], additionalProperties: false },
      maxTokens: 256,
      temperature: 0,
      signal: AbortSignal.timeout(30_000)
    });
    assert.deepEqual(JSON.parse(output), { ok: true });
    console.log(`OpenRouter respondió en el formato esperado con ${getActiveModel()}.`);
  } catch (error) {
    console.error(error instanceof Error && error.name === "AIProviderRequestError" ? error.message : "La prueba no produjo el JSON esperado.");
    process.exitCode = 1;
  }
}
