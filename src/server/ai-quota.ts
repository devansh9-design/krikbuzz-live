// Keeps requests to Gemini within the free quota (SPEC 3.11, "Sharing the free quota" and
// "Tracking"). Kept in memory: a restart counts today's requests again from the database.

/** Of GEMINI_RPD. */
const DAILY_SHARE = { chat: 0.35, commentary: 0.5, ask: 0.15 } as const;
export type AiFeature = keyof typeof DAILY_SHARE;

/** The most requests a feature may make in a day. */
export const dailyLimit = (feature: AiFeature, rpd: number): number => Math.floor(rpd * DAILY_SHARE[feature]);

export interface AiLimits {
  /** Requests a minute, for all features together. */
  rpm: number;
  /** Input tokens a minute, for all features together. */
  tpm: number;
  /** Requests a day. Each feature has its own share. */
  rpd: number;
}

export type QuotaRefusal = 'day_limit' | 'minute_limit' | 'told_to_wait';

export interface QuotaPlace {
  /** Replaces the estimate with the count from Gemini's reply. */
  setTokens(tokens: number): void;
  /** The request was never sent, so it doesn't count. */
  cancel(): void;
}

export interface AiQuota {
  /** Counts a request about to be sent, or says why it must not be. */
  take(feature: AiFeature, estimatedTokens: number): QuotaPlace | QuotaRefusal;
  /** Google said "too many requests": nothing is sent for this long. */
  waitFor(ms: number): void;
  /** Google said that the day's quota is used up. */
  waitForNextDay(): void;
}

const MINUTE_MS = 60_000;

export const AI_TIME_ZONE = 'America/Los_Angeles';
const pacificDate = new Intl.DateTimeFormat('en-CA', { timeZone: AI_TIME_ZONE, dateStyle: 'short' });
/** Such as "2026-12-26": the day that Google's quota counts. */
export const quotaDay = (at: number): string => pacificDate.format(at);

/** Commentary can wait, so it leaves the rest of each minute to chat and Ask. */
const MINUTE_SHARE: Partial<Record<AiFeature, number>> = { commentary: 2 / 3 };

export function createAiQuota(
  { rpm, tpm, rpd }: AiLimits,
  /** Requests already made today. */
  usedToday: Partial<Record<AiFeature, number>> = {},
  now: () => number = Date.now,
): AiQuota {
  const dayNow = () => quotaDay(now());
  let day = dayNow();
  let used = { ...usedToday };
  /** Requests of the last minute, oldest first. */
  let recent: { at: number; tokens: number }[] = [];
  let waitUntil = 0;
  let finishedDay: string | null = null;

  return {
    take(feature, estimatedTokens) {
      const today = dayNow();
      if (today !== day) {
        day = today;
        used = {};
      }
      if (finishedDay === today) return 'day_limit';
      if (now() < waitUntil) return 'told_to_wait';
      const usedByFeature = used[feature] ?? 0;
      if (usedByFeature >= dailyLimit(feature, rpd)) return 'day_limit';
      recent = recent.filter(({ at }) => at > now() - MINUTE_MS);
      const tokens = recent.reduce((sum, each) => sum + each.tokens, 0);
      const share = MINUTE_SHARE[feature] ?? 1;
      if (recent.length >= Math.max(1, Math.floor(rpm * share)) || tokens + estimatedTokens > tpm * share) return 'minute_limit';

      const request = { at: now(), tokens: estimatedTokens };
      recent.push(request);
      used[feature] = usedByFeature + 1;
      return {
        setTokens: (actual) => void (request.tokens = actual),
        cancel() {
          recent = recent.filter((each) => each !== request);
          if (day === today) used[feature] = Math.max(0, (used[feature] ?? 0) - 1);
        },
      };
    },
    waitFor(ms) {
      waitUntil = Math.max(waitUntil, now() + ms);
    },
    waitForNextDay() {
      finishedDay = dayNow();
    },
  };
}
