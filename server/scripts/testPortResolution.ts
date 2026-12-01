import assert from "assert";
import { resolveServerPort } from "../config/serverPort";

function runPortResolutionTests() {
  console.log("=== INICIANDO PRUEBAS DE RESOLUCIÓN DE PUERTO DE HOSTING ===");

  console.log("[TEST 1] Verificando fallback por defecto a puerto 3000...");
  assert.strictEqual(resolveServerPort(undefined), 3000);
  assert.strictEqual(resolveServerPort(""), 3000);
  assert.strictEqual(resolveServerPort("   "), 3000);
  console.log("  [OK] Fallback por defecto a 3000 verificado.");

  console.log("[TEST 2] Verificando puertos dinámicos válidos...");
  assert.strictEqual(resolveServerPort("8080"), 8080);
  assert.strictEqual(resolveServerPort(" 3005 "), 3005);
  assert.strictEqual(resolveServerPort("65535"), 65535);
  console.log("  [OK] Puertos dinámicos válidos verificados.");

  console.log("[TEST 3] Verificando rechazo de valores mal escritos...");
  assert.throws(() => resolveServerPort("invalid"), /Configuración de puerto inválida/);
  assert.throws(() => resolveServerPort("3000abc"), /Configuración de puerto inválida/);
  assert.throws(() => resolveServerPort("30.5"), /Configuración de puerto inválida/);
  console.log("  [OK] Valores mal escritos rechazados explícitamente.");

  console.log("[TEST 4] Verificando rechazo de puertos fuera de rango...");
  assert.throws(() => resolveServerPort("0"), /no es un puerto TCP válido/);
  assert.throws(() => resolveServerPort("65536"), /no es un puerto TCP válido/);
  console.log("  [OK] Puertos fuera de rango rechazados explícitamente.");

  console.log("\n=== PRUEBAS DE RESOLUCIÓN DE PUERTO COMPLETADAS CON ÉXITO ===");
}

runPortResolutionTests();
