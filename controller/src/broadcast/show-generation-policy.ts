// When the station may write a Sub/Show episode by itself, and when it tries a
// failed one again. Pure decisions over the live gates: the owner of the plans
// is show-preparation.ts.
//
// An episode costs two model calls, and up to six with a coverage correction
// and repairs, and every future airing in the horizon wants one. So automatic
// generation stands behind the same gates as the rest of the AI's own work.
// An operator's press (a takeover preview, Regenerate) asks none of them.

import { picksAllowed } from './dj-budget.js';
import { djCallsAllowed } from './listeners.js';
import { aiOnAir } from './station-mode.js';
import { ShowPlanningError } from './show-planning-policy.js';

// At the HARD token cap only, as picks are: a plan decides what an episode
// plays, so it is not optional speech, which the soft tier already mutes.
// A closed gate is not a failure: nothing is recorded, no attempt is spent, and
// the hourly sweep or the episode's own airing asks again once it opens.
export function automaticGenerationAllowed(): boolean {
  return aiOnAir() && djCallsAllowed() && picksAllowed();
}

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const LONGEST_WAIT_MS = 6 * HOUR_MS;

// When to try again after `attempts` failures in a row on one configuration, or
// null to wait for the operator. The second try comes after a minute. After that
// a persona with no musical detail is final: the persona is in the episode's
// configuration, so the edit that fixes it starts a new count. The library is
// not, so too little matching music is asked about again, at the longest wait
// because one try can cost six calls. Anything else, such as a model or library
// that was down, is asked again further apart each time. Both get one more try
// as the episode starts.
export function nextGenerationAttemptAt(
  { error, attempts, now, startsAt }: { error: unknown; attempts: number; now: number; startsAt: number },
): number | null {
  if (attempts < 2) return now + MINUTE_MS;
  const verdict = error instanceof ShowPlanningError ? error.code : null;
  if (verdict === 'persona-readiness') return null;
  const at = now + (verdict === 'library-fit' || verdict === 'library-coverage'
    ? LONGEST_WAIT_MS : Math.min(LONGEST_WAIT_MS, HOUR_MS * 2 ** (attempts - 2)));
  return startsAt > now ? Math.min(at, startsAt) : at;
}
