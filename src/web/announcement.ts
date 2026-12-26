import type { FeedView } from './feed.js';

/** What a screen reader says after the latest ball: only wickets and results, never every ball. */
export function announcementOf({ latest, match }: FeedView): string | null {
  if (latest?.result) return `${latest.result}. The next match is starting.`;
  if (!latest?.wicket) return null;
  const wicket = `Wicket. ${latest.description}.`;
  // The tenth wicket can end the first innings, and the score is then the next one's.
  return latest.innings === match.currentInnings
    ? `${wicket} ${match.battingTeam} ${match.score} for ${match.wickets}.`
    : `${wicket} End of the first innings. ${match.battingTeam} need ${match.target} to win.`;
}
