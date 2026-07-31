'use client';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

const OPEN_DELAY_MS = 250;   // hover intent — don't flash lightboxes while scanning rows
const CLOSE_GRACE_MS = 200;  // time to travel from button into the panel

/**
 * The 🫧 bubbles affordance: click opens InsightX in a new tab; hovering pops a
 * lightbox iframe preview. Rendered via portal — the virtualized rows are
 * transformed, which would re-anchor position:fixed and clip the overlay.
 */
export default function BubblesHover({ ca }: { ca: string }) {
  const [open, setOpen] = useState(false);
  const [booted, setBooted] = useState(false); // iframe load event — fires cross-origin
  const openTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const url = `https://app.insightx.network/bubblemaps/solana/${ca}`;

  useEffect(() => () => {
    if (openTimer.current) clearTimeout(openTimer.current);
    if (closeTimer.current) clearTimeout(closeTimer.current);
  }, []);

  function scheduleOpen() {
    if (closeTimer.current) { clearTimeout(closeTimer.current); closeTimer.current = null; }
    if (!open && !openTimer.current) {
      openTimer.current = setTimeout(() => { openTimer.current = null; setOpen(true); }, OPEN_DELAY_MS);
    }
  }
  function scheduleClose() {
    if (openTimer.current) { clearTimeout(openTimer.current); openTimer.current = null; }
    if (open && !closeTimer.current) {
      closeTimer.current = setTimeout(() => {
        closeTimer.current = null;
        setOpen(false);
        setBooted(false); // fresh spinner next time
      }, CLOSE_GRACE_MS);
    }
  }
  function holdOpen() {
    if (closeTimer.current) { clearTimeout(closeTimer.current); closeTimer.current = null; }
  }

  return (
    <>
      <button
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          window.open(url, '_blank', 'noopener');
        }}
        onMouseEnter={scheduleOpen}
        onMouseLeave={scheduleClose}
        title="Holder bubble map (InsightX) — hover to preview"
        className="rounded border border-neutral-700 px-1 text-[10px] text-neutral-400 hover:text-neutral-200"
      >
        🫧 bubbles
      </button>
      {open && typeof document !== 'undefined' &&
        createPortal(
          <div className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center">
            <div className="absolute inset-0 bg-black/70" />
            <div
              onMouseEnter={holdOpen}
              onMouseLeave={scheduleClose}
              className="pointer-events-auto relative flex h-[72vh] w-[78vw] max-w-5xl flex-col overflow-hidden rounded-lg border border-neutral-700 bg-neutral-950 shadow-2xl"
            >
              <div className="flex items-center justify-between gap-3 border-b border-neutral-800 px-3 py-1.5 text-[11px] text-neutral-500">
                <span className="truncate font-mono">{ca}</span>
                <span className="hidden shrink-0 text-neutral-600 sm:inline">
                  brand-new tokens may show an empty map while InsightX generates it
                </span>
                <a href={url} target="_blank" rel="noreferrer" className="shrink-0 text-sky-400 hover:text-sky-300">
                  open in InsightX ↗
                </a>
              </div>
              <div className="relative flex-1">
                <iframe
                  src={url}
                  onLoad={() => setBooted(true)}
                  className="absolute inset-0 h-full w-full"
                  sandbox="allow-scripts allow-same-origin allow-popups"
                  referrerPolicy="no-referrer"
                  title="InsightX holder bubble map"
                />
                {!booted && (
                  <div className="pointer-events-none absolute inset-0 grid place-items-center bg-neutral-950">
                    <div className="flex flex-col items-center gap-2 text-xs text-neutral-500">
                      <span className="inline-block h-5 w-5 animate-spin rounded-full border-2 border-neutral-700 border-t-neutral-300" />
                      loading InsightX bubble map…
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
