import { describe, expect, it } from 'vitest';
import { buildCalendar } from '../shared/calendar';
import { ZERO_CATS, scoreKey, type CatTotals, type LMatchup } from '../shared/league';
import { parseCats, planCorrection } from '../server/correction';
import { HttpError } from '../server/store';
import { buildTeacherResults, finalRow, semiRows, type Snapshot } from '../server/views';

// 2 divisions × 2 teams, 2 regular weeks, then semifinals and the Super Bowl (week ids 1–4).
const cal = buildCalendar('2026-11-30', 2, []);
const [W1, W2, SEMI, SB] = cal;
const pts = (work: number): CatTotals => ({ ...ZERO_CATS, work });

/** Builds the league as ensureDerived() leaves it once weeks 1..finalizedThrough have locked. */
function league(finalizedThrough: number, weekly: Record<number, Record<number, number>>): Snapshot {
  const matchups: LMatchup[] = [
    { id: 1, weekId: 1, teamAId: 1, teamBId: 2, bracketSlot: null, seedA: null, seedB: null },
    { id: 2, weekId: 1, teamAId: 3, teamBId: 4, bracketSlot: null, seedA: null, seedB: null },
    { id: 3, weekId: 2, teamAId: 1, teamBId: 2, bracketSlot: null, seedA: null, seedB: null },
    { id: 4, weekId: 2, teamAId: 3, teamBId: 4, bracketSlot: null, seedA: null, seedB: null },
  ];
  const scores = new Map<string, CatTotals>();
  for (const [weekId, byTeam] of Object.entries(weekly)) {
    if (Number(weekId) > finalizedThrough) continue;
    for (const [teamId, p] of Object.entries(byTeam)) scores.set(scoreKey(Number(weekId), Number(teamId)), pts(p));
  }
  const snap: Snapshot = {
    season: { name: 'Test', firstMonday: '2026-11-30', regularWeeks: 2 },
    weeks: cal.map((w, i) => ({ ...w, id: i + 1, finalized: i + 1 <= finalizedThrough })),
    divisions: [
      { id: 1, name: 'Room 1', teacherName: 'A', sortOrder: 1 },
      { id: 2, name: 'Room 2', teacherName: 'B', sortOrder: 2 },
    ],
    teams: [1, 2, 3, 4].map((id) => ({ id, divisionId: id <= 2 ? 1 : 2, nfl: ['kc', 'chi', 'gb', 'dal'][id - 1], createdOrder: id, tiebreakSeed: id / 10 })),
    matchups,
    scores,
  };
  let nextId = 5;
  if (finalizedThrough >= 2) for (const r of semiRows(snap)!) matchups.push({ id: nextId++, weekId: r.weekId, teamAId: r.teamAId, teamBId: r.teamBId, bracketSlot: r.slot, seedA: r.seedA, seedB: r.seedB });
  if (finalizedThrough >= 3) {
    const r = finalRow(snap)!;
    matchups.push({ id: nextId++, weekId: r.weekId, teamAId: r.teamAId, teamBId: r.teamBId, bracketSlot: 'final', seedA: r.seedA, seedB: r.seedB });
  }
  return snap;
}

// Team 1 wins its division in both weeks by a wide margin; team 3 wins the other division.
const SCORES = {
  1: { 1: 50, 2: 10, 3: 40, 4: 20 },
  2: { 1: 50, 2: 10, 3: 40, 4: 20 },
  3: {} as Record<number, number>,
  4: {} as Record<number, number>,
};

const status = (fn: () => unknown): number | null => {
  try {
    fn();
    return null;
  } catch (e) {
    if (e instanceof HttpError) return e.status;
    throw e;
  }
};

describe('Correction rules', () => {
  it('only corrects weeks that have locked', () => {
    const snap = league(0, SCORES);
    expect(status(() => planCorrection(snap, 1, 1, pts(5), W1.startAt + 1000))).toBe(409);
  });

  it('rejects unknown weeks, teams without a game, and no-op changes', () => {
    const snap = league(1, SCORES);
    const now = W1.lockAt + 1000;
    expect(status(() => planCorrection(snap, 99, 1, pts(5), now))).toBe(404);
    expect(status(() => planCorrection(snap, 1, 42, pts(5), now))).toBe(409);
    expect(status(() => planCorrection(snap, 1, 1, pts(50), now))).toBe(400);
  });

  it('validates category totals', () => {
    expect(parseCats({ work: 1, participation: 2, voice: 3, positivity: 4 })).toEqual({ work: 1, participation: 2, voice: 3, positivity: 4 });
    expect(status(() => parseCats({ work: -1, participation: 0, voice: 0, positivity: 0 }))).toBe(400);
    expect(status(() => parseCats({ work: 1.5, participation: 0, voice: 0, positivity: 0 }))).toBe(400);
    expect(status(() => parseCats({ work: 1000, participation: 0, voice: 0, positivity: 0 }))).toBe(400);
    expect(status(() => parseCats({ work: 1 }))).toBe(400);
    expect(status(() => parseCats(null))).toBe(400);
  });

  it('allows correcting a published regular week before the bracket exists', () => {
    const snap = league(1, SCORES);
    const plan = planCorrection(snap, 1, 2, pts(60), W2.startAt + 1000);
    expect(plan.before).toEqual(pts(10));
    expect(plan.after).toEqual(pts(60));
    expect(plan.rebuild).toBeNull();
  });

  it('leaves the bracket alone when the seeds do not move', () => {
    const snap = league(2, SCORES);
    const plan = planCorrection(snap, 1, 1, pts(45), W2.lockAt + 1000);
    expect(plan.rebuild).toBeNull();
  });

  it('rebuilds the semifinals when a correction moves the seeds, until the playoffs start', () => {
    const snap = league(2, SCORES);
    // Team 2 should have won week 1 by a lot, which moves the seeds.
    const corrected = league(2, { ...SCORES, 1: { ...SCORES[1], 2: 70 } });
    expect(semiRows(corrected)).not.toEqual(semiRows(snap));
    const plan = planCorrection(snap, 1, 2, pts(70), SEMI.startAt - 1);
    expect(plan.rebuild?.remove).toEqual(['semi1', 'semi2', 'final']);
    expect(plan.rebuild?.insert).toEqual(semiRows(corrected));
    expect(status(() => planCorrection(snap, 1, 2, pts(70), SEMI.startAt))).toBe(409);
  });

  it('rebuilds the Super Bowl when a semifinal winner changes, until Super Bowl week starts', () => {
    const semis = league(2, SCORES).matchups.filter((m) => m.bracketSlot === 'semi1');
    const s1 = semis[0];
    const withSemis = { ...SCORES, 3: { [s1.teamAId]: 30, [s1.teamBId]: 20 } };
    const snap = league(3, withSemis);
    const plan = planCorrection(snap, 3, s1.teamBId, pts(31), SEMI.lockAt + 1000);
    expect(plan.rebuild?.remove).toEqual(['final']);
    expect(plan.rebuild?.insert[0]).toMatchObject({ slot: 'final', weekId: 4, teamAId: s1.teamBId, seedA: 4 });
    expect(status(() => planCorrection(snap, 3, s1.teamBId, pts(31), SB.startAt))).toBe(409);
    // A tie on the corrected score keeps the higher seed through: no change to the final.
    expect(planCorrection(snap, 3, s1.teamBId, pts(30), SEMI.lockAt + 1000).rebuild).toBeNull();
  });

  it('lets the Super Bowl result be corrected after it locks', () => {
    const s = league(2, SCORES).matchups.filter((m) => m.bracketSlot);
    const all = { ...SCORES, 3: Object.fromEntries(s.flatMap((m) => [[m.teamAId, 30], [m.teamBId, 20]])), 4: {} as Record<number, number> };
    const snap = league(3, all);
    const final = snap.matchups.find((m) => m.bracketSlot === 'final')!;
    snap.weeks[3].finalized = true;
    snap.scores.set(scoreKey(4, final.teamAId), pts(10));
    snap.scores.set(scoreKey(4, final.teamBId), pts(20));
    const plan = planCorrection(snap, 4, final.teamAId, pts(25), SB.publishAt + 1000);
    expect(plan.rebuild).toBeNull();
  });
});

describe('Teacher results view', () => {
  it('lists locked weeks newest first with their games, and marks which are public', () => {
    const snap = league(2, SCORES);
    const data = buildTeacherResults(snap, W2.lockAt + 1000, []);
    expect(data.weeks.map((w) => [w.week.id, w.published])).toEqual([
      [2, false],
      [1, true],
    ]);
    expect(data.weeks[1].games[0].a.cats.work).toBe(50);
  });
});
