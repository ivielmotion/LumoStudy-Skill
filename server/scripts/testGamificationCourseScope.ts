import assert from "node:assert/strict";
import { calculateGamificationStateFromEvents } from "../study/gamificationDomain";
import { GamificationEvent } from "../../src/types";

const events: GamificationEvent[] = [
  {
    id: "event-course-a",
    idempotencyKey: "idempotency-course-a",
    outcomeKey: "outcome-course-a",
    courseId: "course-a",
    activityKind: "quiz",
    xpEarned: 40,
    cardsMasteredDelta: 0,
    quizzesDelta: 1,
    gamesDelta: 0,
    occurredAt: "2026-08-23T10:00:00Z"
  },
  {
    id: "event-course-b",
    idempotencyKey: "idempotency-course-b",
    outcomeKey: "outcome-course-b",
    courseId: "course-b",
    activityKind: "flashcard",
    xpEarned: 120,
    cardsMasteredDelta: 2,
    quizzesDelta: 0,
    gamesDelta: 0,
    occurredAt: "2026-08-23T10:00:00Z"
  }
];

const courseAState = calculateGamificationStateFromEvents(events, "default-profile", "course-a");
assert.equal(courseAState.courseId, "course-a");
assert.equal(courseAState.xp, 40);
assert.equal(courseAState.quizzesCompleted, 1);
assert.equal(courseAState.cardsMastered, 0);

const courseBState = calculateGamificationStateFromEvents(events, "default-profile", "course-b");
assert.equal(courseBState.courseId, "course-b");
assert.equal(courseBState.xp, 120);
assert.equal(courseBState.cardsMastered, 2);
assert.equal(courseBState.quizzesCompleted, 0);

const deletedCourseState = calculateGamificationStateFromEvents(
  events.filter(event => event.courseId !== "course-a"),
  "default-profile",
  "course-a"
);
assert.equal(deletedCourseState.xp, 0);
assert.equal(deletedCourseState.streakDays, 0);

console.log("✅ Gamificación separada por curso: OK");
