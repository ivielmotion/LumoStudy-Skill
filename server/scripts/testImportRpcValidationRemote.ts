import fs from "fs";
import path from "path";
import { createSupabaseServerClient } from "../persistence/supabaseServerClient";

function loadEnv(): void {
  const envPath = path.resolve(process.cwd(), ".env.local");
  if (!fs.existsSync(envPath)) {
    throw new Error("No existe el archivo .env.local");
  }

  const envContent = fs.readFileSync(envPath, "utf8");
  for (const line of envContent.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;

    const separator = trimmed.indexOf("=");
    if (separator === -1) continue;

    const key = trimmed.slice(0, separator).trim();
    const value = trimmed.slice(separator + 1).replace(/^['"]|['"]$/g, "").trim();
    process.env[key] = value;
  }
}

async function testRemoteRpcValidation(): Promise<void> {
  console.log("=== INICIANDO VALIDACION REMOTA DE RPC DE IMPORTACION ===");
  loadEnv();

  const client = createSupabaseServerClient();
  const targetProjectUrl = process.env.SUPABASE_URL || "";
  if (!targetProjectUrl.includes("yxurbjojhyfkjazciajn")) {
    throw new Error("SUPABASE_URL no apunta al proyecto LumoStudy esperado");
  }

  console.log(`- Proyecto Objetivo: ${targetProjectUrl}`);
  console.log("- Reference ID: yxurbjojhyfkjazciajn");
  console.log("- Invocando RPC con payload vacio e invalido...");

  const { data, error } = await client.rpc("import_course_snapshot_rpc", {
    snapshot: {}
  });

  if (!error) {
    throw new Error(`La RPC acepto inesperadamente el payload invalido: ${JSON.stringify(data)}`);
  }

  console.log("[RESPUESTA DE SUPABASE]");
  console.log(`- Error Code: ${error.code}`);
  console.log(`- Mensaje: ${error.message}`);
  console.log(`- Detalles: ${error.details || "Ninguno"}`);

  const errorText = `${error.code || ""} ${error.message || ""} ${error.details || ""}`.toLowerCase();
  const isSchemaExposureFailure =
    error.code === "PGRST202" ||
    errorText.includes("function public.import_course_snapshot_rpc");
  if (isSchemaExposureFailure) {
    throw new Error("La RPC sigue inaccesible desde public; PGRST202 no es una validacion correcta");
  }

  const isExpectedValidationFailure =
    error.code === "P0001" ||
    errorText.includes("snapshot") ||
    errorText.includes("course.id");
  if (!isExpectedValidationFailure) {
    throw new Error(`La RPC devolvio un error no esperado: ${error.code || "sin codigo"}`);
  }

  console.log("[RESULTADO]: payload invalido rechazado por la validacion de la RPC (PASS).");
}

testRemoteRpcValidation().catch((error: unknown) => {
  console.error("Fallo de validacion remota de la RPC:", error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
