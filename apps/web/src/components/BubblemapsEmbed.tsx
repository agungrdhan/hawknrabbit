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
        <iframe
          src={`https://app.bubblemaps.io/sol/token/${ca}`}
          className="mt-2 h-[420px] w-full rounded border border-neutral-800"
          loading="lazy"
          sandbox="allow-scripts allow-same-origin allow-popups"
          title="Bubblemaps holder clusters"
        />
      )}
    </section>
  );
}
