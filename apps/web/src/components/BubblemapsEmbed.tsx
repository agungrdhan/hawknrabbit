'use client';
import { useState } from 'react';

export default function BubblemapsEmbed({ ca }: { ca: string }) {
  const [open, setOpen] = useState(false);
  return (
    <section className="rounded border border-neutral-800 p-3">
      <button onClick={() => setOpen(!open)} className="flex w-full items-center justify-between text-xs uppercase text-neutral-500">
        <span>Holder clusters (Bubblemaps)</span>
        <span>{open ? '▾ hide' : '▸ show'}</span>
      </button>
      {open && (
        <>
          <a href={`https://app.bubblemaps.io/sol/token/${ca}`} target="_blank" rel="noreferrer"
            className="mt-2 inline-block text-xs text-sky-400">open in Bubblemaps ↗</a>
          <iframe
            src={`https://app.bubblemaps.io/sol/token/${ca}`}
            className="mt-2 h-[420px] w-full rounded border border-neutral-800"
            loading="lazy"
            sandbox="allow-scripts allow-same-origin allow-popups"
            title="Bubblemaps holder clusters"
          />
        </>
      )}
    </section>
  );
}
