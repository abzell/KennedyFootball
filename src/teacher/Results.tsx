import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { CATEGORIES, CATEGORY_INFO, catTotal, type CatTotals } from '../../shared/league';
import { TZ } from '../../shared/time';
import type { Game, TeacherResultsData } from '../../shared/types';
import { Helmet } from '../components/Helmet';
import { Modal } from '../components/Install';
import { Notice, slotTitle } from '../components/ui';
import { useApi, useLookup, type Lookup } from '../lib';
import { useTeacher } from './Teacher';

const WHEN = new Intl.DateTimeFormat('en-US', { timeZone: TZ, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

interface Editing {
  weekId: number;
  weekLabel: string;
  teamId: number;
  cats: CatTotals;
}

function EditScore({ edit, l, onClose, onSaved }: { edit: Editing; l: Lookup; onClose: () => void; onSaved: (d: TeacherResultsData) => void }) {
  const { call } = useTeacher();
  const [vals, setVals] = useState<Record<string, string>>(() => Object.fromEntries(CATEGORIES.map((c) => [c, String(edit.cats[c])])));
  const [reason, setReason] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const team = l.team(edit.teamId).nfl;
  const parsed = Object.fromEntries(CATEGORIES.map((c) => [c, Number(vals[c])])) as CatTotals;
  const valid = CATEGORIES.every((c) => /^\d{1,3}$/.test(vals[c]));
  const changed = valid && CATEGORIES.some((c) => parsed[c] !== edit.cats[c]);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!changed || busy) return;
    setBusy(true);
    setErr(null);
    try {
      onSaved(await call<TeacherResultsData>(`/api/teacher/results/${edit.weekId}/teams/${edit.teamId}`, { method: 'PUT', body: { cats: parsed, reason } }));
    } catch (e2) {
      setErr((e2 as Error).message);
      setBusy(false);
    }
  };

  return (
    <Modal title={`Correct ${team.name}`} onClose={onClose}>
      <form onSubmit={save} className="space-y-3">
        <p className="text-sm text-mute">
          {edit.weekLabel} final totals. Standings, power rankings and the playoff bracket update to match.
        </p>
        <div className="grid grid-cols-2 gap-3">
          {CATEGORIES.map((c) => (
            <div key={c}>
              <label className="label" htmlFor={`fix-${c}`}>
                {CATEGORY_INFO[c].label}
              </label>
              <input
                id={`fix-${c}`}
                className="input tabular-nums"
                inputMode="numeric"
                maxLength={3}
                value={vals[c]}
                onChange={(e) => setVals((v) => ({ ...v, [c]: e.target.value.replace(/\D/g, '') }))}
              />
              {valid && parsed[c] !== edit.cats[c] && <p className="mt-1 text-xs text-gold">was {edit.cats[c]}</p>}
            </div>
          ))}
        </div>
        <p className="font-semibold">
          Total: {catTotal(edit.cats)} → {valid ? catTotal(parsed) : '?'}
        </p>
        <div>
          <label className="label" htmlFor="fix-reason">
            Reason (optional)
          </label>
          <input id="fix-reason" className="input" maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Points were given to the wrong team" />
        </div>
        {err && (
          <p className="text-sm text-loss" role="alert">
            {err}
          </p>
        )}
        <button type="submit" className="btn btn-gold w-full" disabled={!changed || busy}>
          {busy ? 'Saving…' : 'Save correction'}
        </button>
      </form>
    </Modal>
  );
}

function GameRow({ game, l, onEdit }: { game: Game; l: Lookup; onEdit: (teamId: number, cats: CatTotals) => void }) {
  const winner = game.winnerId;
  return (
    <div className="card overflow-hidden">
      {game.slot && <div className="border-b border-line px-3 py-1 text-xs font-semibold uppercase text-gold">{slotTitle(game.slot)}</div>}
      {[game.a, game.b].map((s) => {
        const t = l.team(s.teamId).nfl;
        return (
          <div key={s.teamId} className="flex items-center gap-3 border-b border-line/60 px-3 py-2 last:border-b-0">
            <Helmet nfl={t.id} size={36} />
            <div className="min-w-0 flex-1">
              <div className={`truncate font-semibold ${winner === s.teamId ? 'text-win' : ''}`}>{t.name}</div>
              <div className="truncate text-xs text-mute">{CATEGORIES.map((c) => `${CATEGORY_INFO[c].short} ${s.cats[c]}`).join(' · ')}</div>
            </div>
            <div className="display w-12 text-right text-2xl font-bold tabular-nums">{s.score}</div>
            <button type="button" className="btn" onClick={() => onEdit(s.teamId, s.cats)} aria-label={`Correct ${t.name}'s score`}>
              Edit
            </button>
          </div>
        );
      })}
      {game.outcome === 'T' && <div className="px-3 py-1 text-xs text-mute">Tie</div>}
      {game.onSeed && <div className="px-3 py-1 text-xs text-mute">Tied: higher seed advances</div>}
    </div>
  );
}

export default function Results() {
  const { data, error, setData } = useApi<TeacherResultsData>('/api/teacher/results', 60000);
  const l = useLookup(data);
  const [weekId, setWeekId] = useState<number | null>(null);
  const [edit, setEdit] = useState<Editing | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  useEffect(() => {
    if (data && !data.weeks.some((w) => w.week.id === weekId)) setWeekId(data.weeks[0]?.week.id ?? null);
  }, [data, weekId]);

  if (!data) return <Notice>{error?.message ?? 'Loading…'}</Notice>;
  const entry = data.weeks.find((w) => w.week.id === weekId) ?? data.weeks[0];
  const header = (
    <div className="mb-3 flex flex-wrap items-center gap-3">
      <h1 className="display flex-1 text-2xl font-bold">Correct results</h1>
      <Link to="/teacher/log" className="text-sm text-mute underline">
        Back to the log
      </Link>
    </div>
  );
  if (!entry) {
    return (
      <div>
        {header}
        <Notice>No week has locked yet. While a week is open, fix mistakes by deleting awards in the Log.</Notice>
      </div>
    );
  }
  const log = data.corrections.filter((c) => c.weekId === entry.week.id);

  return (
    <div className="mx-auto max-w-3xl">
      {header}
      <p className="mb-3 text-sm text-mute">Locked weeks are final for scoring, but a teacher can fix a team's totals here. Every correction is recorded below.</p>
      <label className="mb-3 flex items-center gap-2 text-sm">
        <span className="text-mute">Week</span>
        <select className="input w-auto" value={entry.week.id} onChange={(e) => setWeekId(Number(e.target.value))}>
          {data.weeks.map((w) => (
            <option key={w.week.id} value={w.week.id}>
              {w.week.label}
              {w.published ? '' : ' (not public yet)'}
            </option>
          ))}
        </select>
      </label>
      {saved && (
        <p className="mb-3 text-sm text-win" role="status">
          {saved}
        </p>
      )}
      <div className="grid gap-3 md:grid-cols-2">
        {entry.games.map((g) => (
          <GameRow key={g.id} game={g} l={l} onEdit={(teamId, cats) => setEdit({ weekId: entry.week.id, weekLabel: entry.week.label, teamId, cats })} />
        ))}
      </div>

      <h2 className="display mb-2 mt-6 text-xl font-bold">Corrections to {entry.week.label}</h2>
      {log.length === 0 ? (
        <p className="text-sm text-mute">None.</p>
      ) : (
        <ul className="card divide-y divide-line/60">
          {log.map((c) => (
            <li key={c.id} className="px-3 py-2 text-sm">
              <div className="font-semibold">
                {l.team(c.teamId).nfl.name}: {catTotal(c.before)} → {catTotal(c.after)}
              </div>
              <div className="text-xs text-mute">
                {CATEGORIES.filter((k) => c.before[k] !== c.after[k])
                  .map((k) => `${CATEGORY_INFO[k].short} ${c.before[k]} → ${c.after[k]}`)
                  .join(' · ')}
                {' · '}
                {WHEN.format(c.createdAt)}
              </div>
              {c.reason && <div className="mt-1">“{c.reason}”</div>}
            </li>
          ))}
        </ul>
      )}

      {edit && (
        <EditScore
          edit={edit}
          l={l}
          onClose={() => setEdit(null)}
          onSaved={(d) => {
            setData(d);
            setSaved(`${l.team(edit.teamId).nfl.name}'s ${edit.weekLabel} score was corrected.`);
            setEdit(null);
          }}
        />
      )}
    </div>
  );
}
