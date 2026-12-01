import assert from "node:assert/strict";
import { invalidateSmaPackageForUnit } from "../sma/invalidation";
import { SMA_ASR_TABLES } from "../sma/asrTables";

const calls: Array<{ table: string; action: string; payload?: unknown; filters: Array<[string, unknown]> }> = [];

function query(table: string, action: string) {
  const entry = { table, action, filters: [] as Array<[string, unknown]>, payload: undefined as unknown };
  calls.push(entry);
  const builder: any = {
    update(payload: unknown) {
      entry.payload = payload;
      return builder;
    },
    eq(field: string, value: unknown) {
      entry.filters.push([field, value]);
      return builder;
    },
    then(resolve: (value: unknown) => unknown, reject: (error: unknown) => unknown) {
      return Promise.resolve({ data: null, error: null }).then(resolve, reject);
    }
  };
  return builder;
}

const client = { from: (table: string) => query(table, "from") };
await invalidateSmaPackageForUnit("course-1", "unit-1", client as any, "2026-08-28T12:00:00.000Z");

assert.deepEqual(calls.map(call => call.table), [SMA_ASR_TABLES.packages, SMA_ASR_TABLES.attempts]);
assert.deepEqual(calls[0].payload, { status: "stale", updated_at: "2026-08-28T12:00:00.000Z" });
assert.deepEqual(calls[0].filters, [["course_id", "course-1"], ["unit_id", "unit-1"], ["is_current", true]]);
assert.deepEqual(calls[1].payload, { status: "abandoned", completed_at: "2026-08-28T12:00:00.000Z" });
assert.deepEqual(calls[1].filters, [["course_id", "course-1"], ["unit_id", "unit-1"], ["status", "in_progress"]]);

console.log("OK: al invalidar SMA se marca obsoleto el paquete vigente y se abandona el intento activo sin borrar histórico.");
