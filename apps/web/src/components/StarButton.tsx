'use client';
import { useState } from 'react';

/** ★ toggle inside row links — must swallow the click so the row doesn't navigate. */
export default function StarButton(props: { ca: string; watchlisted: boolean; onToggled: () => void }) {
  const [busy, setBusy] = useState(false);
  const [local, setLocal] = useState<boolean | null>(null); // immediate icon flip; poll refresh is authoritative
  const on = local ?? props.watchlisted;
  return (
    <button
      title={on ? 'Remove from watchlist' : 'Add to watchlist'}
      disabled={busy}
      onClick={async (e) => {
        e.preventDefault();
        e.stopPropagation();
        setBusy(true);
        setLocal(!on);
        try {
          await fetch(`/api/tokens/${props.ca}/watch`, { method: on ? 'DELETE' : 'POST' });
          props.onToggled();
        } catch {
          setLocal(null); // revert on failure
        } finally {
          setBusy(false);
        }
      }}
      className={on ? 'text-amber-400' : 'text-neutral-600 hover:text-neutral-300'}
    >
      {on ? '★' : '☆'}
    </button>
  );
}
