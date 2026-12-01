import { GamificationEvent, GamificationState } from "../../src/types";

/**
 * Calcula de forma pura y determinista el estado de gamificación a partir de un conjunto de eventos.
 */
export function calculateGamificationStateFromEvents(
  events: GamificationEvent[],
  profileId: string = "default-profile",
  courseId?: string
): GamificationState {
  const scopedEvents = courseId
    ? (events || []).filter(event => event.courseId === courseId)
    : (events || []);

  if (scopedEvents.length === 0) {
    return {
      profileId,
      ...(courseId ? { courseId } : {}),
      xp: 0,
      level: 1,
      streakDays: 0,
      cardsMastered: 0,
      quizzesCompleted: 0,
      gamesPlayed: 0,
      cognitiveScores: {
        memory: 0,
        speed: 0,
        focus: 0,
        comprehension: 0
      },
      updatedAt: new Date().toISOString()
    };
  }

  let totalXp = 0;
  let totalCardsMastered = 0;
  let totalQuizzes = 0;
  let totalGames = 0;
  const dates = new Set<string>();

  for (const ev of scopedEvents) {
    totalXp += ev.xpEarned || 0;
    totalCardsMastered += ev.cardsMasteredDelta || 0;
    totalQuizzes += ev.quizzesDelta || 0;
    totalGames += ev.gamesDelta || 0;
    if (ev.occurredAt) {
      dates.add(ev.occurredAt.split("T")[0]);
    }
  }

  const streakDays = dates.size;
  const level = Math.floor(totalXp / 200) + 1;

  const memory = Math.min(100, Math.round(totalCardsMastered * 2));
  const speed = Math.min(100, Math.round(totalGames * 3));
  const focus = Math.min(100, Math.round(scopedEvents.length * 1));
  const comprehension = Math.min(100, Math.round(totalQuizzes * 2));

  return {
    profileId,
    ...(courseId ? { courseId } : {}),
    xp: totalXp,
    level,
    streakDays,
    cardsMastered: totalCardsMastered,
    quizzesCompleted: totalQuizzes,
    gamesPlayed: totalGames,
    cognitiveScores: {
      memory,
      speed,
      focus,
      comprehension
    },
    updatedAt: new Date().toISOString()
  };
}
