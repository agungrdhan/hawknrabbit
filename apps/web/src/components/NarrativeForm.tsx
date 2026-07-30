'use client';
import { useState } from 'react';

export default function NarrativeForm(props: {
  ca: string; initialNote: string | null; initialScore: number | null; initialWatchlist: boolean;
}) {
  const [note, setNote] = useState(props.initialNote ?? '');
  const [score, setScore] = useState<string>(props.initialScore != null ? String(props.initialScore) : '');
  const [watchlist, setWatchlist] = useState(props.initialWatchlist);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState('');

  async function save() {
    setError('');
    const res = await fetch(`/api/tokens/${props.ca}/narrative`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ note: note || null, score: score === '' ? null : Number(score), watchlist }),
    });
    if (!res.ok) {
      setError(await res.text());
      return; // never claim "saved" on a rejected write
    }
    setSaved(true);
    setTimeout(() => setSaved(false), 1500);
  }

  return (
    <div className="space-y-2 text-xs">
      <textarea value={note} onChange={(e) => setNote(e.target.value)} placeholder="Narrative note (stage 2 — human judgment)"
        className="w-full h-20 bg-neutral-900 border border-neutral-700 rounded p-2" />
      <div className="flex items-center gap-3">
        <label className="flex items-center gap-1">Narrative score
          <input type="number" min={0} max={100} value={score} onChange={(e) => setScore(e.target.value)}
            className="w-16 bg-neutral-900 border border-neutral-700 rounded px-1" />
        </label>
        <label className="flex items-center gap-1">
          <input type="checkbox" checked={watchlist} onChange={(e) => setWatchlist(e.target.checked)} /> Watchlist
        </label>
        <button onClick={save} className="rounded bg-neutral-200 text-neutral-900 px-2 py-0.5">Save</button>
        {saved && <span className="text-emerald-400">saved</span>}
        {error && <span className="text-red-400">{error}</span>}
      </div>
    </div>
  );
}
