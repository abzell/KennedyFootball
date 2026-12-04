// Teacher corrections to a locked week's final totals (week_score).
//
// A correction changes one team's four category totals for one finalized week. Standings, power
// rankings and the public pages are all derived from week_score, so they follow automatically.
// The only stored thing that depends on results is the playoff bracket, so a correction that would
// change who plays in the playoffs rebuilds those games, as long as that round has not started.

import { CATEGORIES, ZERO_CATS, scoreKey, type CatTotals, type LMatchup } from '../shared/league';
import { HttpError } from './store';
import { finalRow, semiRows, type PlayoffRow, type Snapshot } from './views';

export const MAX_CATEGORY_POINTS = 999;
export const MAX_REASON_LENGTH = 200;

export interface CorrectionPlan {
  before: CatTotals;
  after: CatTotals;
  /** Playoff games to delete and recreate, or null when the bracket is unaffected. */
  rebuild: { remove: PlayoffRow['slot'][]; insert: PlayoffRow[] } | null;
}

/** Validates `{work, participation, voice, positivity}` as whole numbers from 0 to 999. */
export function parseCats(v: unknown): CatTotals {
  if (!v || typeof v !== 'object') throw new HttpError(400, 'Enter a total for every category.');
  const out = { ...ZERO_CATS };
  for (const c of CATEGORIES) {
    const n = (v as Record<string, unknown>)[c];
    if (typeof n !== 'number' || !Number.isInteger(n) || n < 0 || n > MAX_CATEGORY_POINTS) {
      throw new HttpError(400, `Each category total must be a whole number from 0 to ${MAX_CATEGORY_POINTS}.`);
    }
    out[c] = n;
  }
  return out;
}

const sameRow = (m: LMatchup | undefined, r: PlayoffRow | undefined) =>
  !!m && !!r && m.weekId === r.weekId && m.teamAId === r.teamAId && m.teamBId === r.teamBId && m.seedA === r.seedA && m.seedB === r.seedB;

/** Decides whether a correction is allowed and what else it changes. Throws HttpError if not allowed. */
export function planCorrection(snap: Snapshot, weekId: number, teamId: number, after: CatTotals, now: number): CorrectionPlan {
  const week = snap.weeks.find((w) => w.id === weekId);
  if (!week || week.type === 'skip') throw new HttpError(404, 'Week not found.');
  if (!week.finalized || week.lockAt > now) {
    throw new HttpError(409, 'This week has not locked yet. Fix its points in the Log while scoring is open.');
  }
  if (!snap.matchups.some((m) => m.weekId === weekId && (m.teamAId === teamId || m.teamBId === teamId))) {
    throw new HttpError(409, 'That team had no game that week.');
  }
  const before = { ...(snap.scores.get(scoreKey(weekId, teamId)) ?? ZERO_CATS) };
  if (CATEGORIES.every((c) => before[c] === after[c])) throw new HttpError(400, 'Nothing changed.');

  // The league as it would be after the correction.
  const scores = new Map(snap.scores);
  scores.set(scoreKey(weekId, teamId), after);
  const next: Snapshot = { ...snap, scores };
  const slot = (s: PlayoffRow['slot']) => snap.matchups.find((m) => m.bracketSlot === s);
  const started = (type: 'semifinal' | 'superbowl') => {
    const w = snap.weeks.find((x) => x.type === type);
    return !!w && w.startAt <= now;
  };

  let rebuild: CorrectionPlan['rebuild'] = null;
  if (week.type === 'regular' && slot('semi1')) {
    // Any regular-season week can move the seeds once the bracket has been set.
    const rows = semiRows(next);
    if (rows && !(sameRow(slot('semi1'), rows[0]) && sameRow(slot('semi2'), rows[1]))) {
      if (started('semifinal')) {
        throw new HttpError(409, 'This change would alter the playoff seeds, and the playoffs have already started. The bracket can no longer change.');
      }
      rebuild = { remove: ['semi1', 'semi2', 'final'], insert: rows };
    }
  } else if (week.type === 'semifinal' && slot('final')) {
    const row = finalRow(next);
    if (row && !sameRow(slot('final'), row)) {
      if (started('superbowl')) {
        throw new HttpError(409, 'This change would alter who plays in the Super Bowl, and Super Bowl week has already started. The result can no longer change.');
      }
      rebuild = { remove: ['final'], insert: [row] };
    }
  }
  return { before, after, rebuild };
}
