import assert from "node:assert/strict";
import { SupabaseCourseWriteRepository } from "../persistence/supabaseCourseWriteRepository";
import { withSupabaseReadRetry } from "../persistence/supabaseResilience";

async function testReadRetry() {
  let attempts = 0;
  const value = await withSupabaseReadRetry(async () => {
    attempts += 1;
    if (attempts < 3) throw new Error("Supabase persistence error: JWT issued at future");
    return "ok";
  }, "testReadRetry");

  assert.equal(value, "ok");
  assert.equal(attempts, 3, "Una lectura JWT transitoria debe reintentarse dos veces");
}

function createOutcomeClient() {
  let failReads = false;
  let rpcCalls = 0;

  const client = {
    from(table: string) {
      const query: any = {
        select: () => query,
        eq: () => query,
        in: () => query,
        order: () => query,
        maybeSingle: async () => {
          if (failReads) return { data: null, error: { message: "JWT issued at future" } };
          if (table === "lessons") return { data: { course_id: "course-1" }, error: null };
          if (table === "courses") return {
            data: { id: "course-1", title: "Curso de prueba", description: "", created_at: "2026-08-23T00:00:00Z" },
            error: null
          };
          return { data: null, error: null };
        },
        then: (resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) => {
          const result = failReads
            ? { data: null, error: { message: "JWT issued at future" } }
            : { data: [], error: null };
          return Promise.resolve(result).then(resolve, reject);
        }
      };
      return query;
    },
    async rpc() {
      rpcCalls += 1;
      failReads = true;
      return {
        data: {
          savedOutcome: outcome,
          gamificationState: {
            profileId: "default-profile",
            xp: 20,
            level: 1,
            streakDays: 1,
            cardsMastered: 0,
            quizzesCompleted: 0,
            gamesPlayed: 1,
            cognitiveScores: { memory: 0, speed: 3, focus: 1, comprehension: 0 },
            lastActivityDate: "2026-08-23",
            updatedAt: "2026-08-23T00:00:00Z"
          },
          status: "created"
        },
        error: null
      };
    },
    get rpcCalls() {
      return rpcCalls;
    }
  };

  return client;
}

const outcome = {
  courseId: "course-1",
  idempotencyKey: "outcome-resilience-test",
  lessonId: "lesson-1",
  packageId: "package-1",
  sessionId: "session-1",
  activityId: "activity-1",
  kind: "speed" as const,
  lessonKnowledgeItemIds: ["lesson-item-1"],
  score: 1,
  occurredAt: "2026-08-23T00:00:00Z",
  status: "completed" as const
};

async function testPostCommitReadFailureDoesNotUndoSave() {
  const client = createOutcomeClient();
  const repository = new SupabaseCourseWriteRepository(client as any);
  const result = await repository.submitStudyActivityOutcomeAtomic("course-1", outcome);

  assert.equal(client.rpcCalls, 1, "La escritura atómica debe ejecutarse una sola vez");
  assert.equal(result.status, "created");
  assert.equal(result.savedOutcome.idempotencyKey, outcome.idempotencyKey);
  assert.equal(result.gamificationState.gamesPlayed, 1);
  assert.equal(result.srsSummary, undefined, "Una lectura secundaria fallida no debe convertir el guardado en error");
}

await testReadRetry();
await testPostCommitReadFailureDoesNotUndoSave();
console.log("PERSISTENCE RESILIENCE TEST: PASS");
console.log("- Reintento controlado para JWT transitorio");
console.log("- Guardado confirmado aunque falle la hidratación SRS posterior");
