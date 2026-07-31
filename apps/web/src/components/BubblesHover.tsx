'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

const OPEN_DELAY_MS = 250;   // hover intent — don't flash lightboxes while scanning rows
const CLOSE_GRACE_MS = 250;  // time to travel from button into the panel

export function insightxUrl(ca: string): string {
  return `https://app.insightx.network/bubblemaps/sol/${ca}`;
}

/**
 * In-row 🫧 button. Click opens InsightX in a new tab; hover asks the single
 * lightbox host (owned by the table) to preview. The lightbox deliberately does
 * NOT live inside the row: virtualized rows unmount/re-sort on every poll,
 * which would kill (or stack) an in-row overlay mid-hover.
 */
export default function BubblesButton({
  ca,
  onPreview,
  onPreviewCancel,
}: {
  ca: string;
  onPreview: (ca: string) => void;
  onPreviewCancel: () => void;
}) {
  return (
    <button
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        window.open(insightxUrl(ca), '_blank', 'noopener');
      }}
      onMouseEnter={() => onPreview(ca)}
      onMouseLeave={onPreviewCancel}
      title="Holder bubble map (InsightX) — hover to preview"
      className="rounded border border-neutral-700 px-1 text-[10px] text-neutral-400 hover:text-neutral-200"
    >
      🫧 bubbles
    </button>
  );
}

/**
 * Hook owning ONE lightbox for the whole table (mount `lightbox` once, outside
 * the virtualized list). `requestPreview`/`cancelPreview` are referentially
 * stable so memoized rows can receive them without re-rendering.
 */
export function useBubblesLightbox(): {
  requestPreview: (ca: string) => void;
  cancelPreview: () => void;
  lightbox: React.ReactNode;
} {
  const [ca, setCa] = useState<string | null>(null);
  const [booted, setBooted] = useState(false);
  const caRef = useRef<string | null>(null);
  const openTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => () => {
    if (openTimer.current) clearTimeout(openTimer.current);
    if (closeTimer.current) clearTimeout(closeTimer.current);
  }, []);

  const requestPreview = useCallback((nextCa: string) => {
    if (closeTimer.current) { clearTimeout(closeTimer.current); closeTimer.current = null; }
    if (caRef.current === nextCa) return; // already showing
    if (openTimer.current) clearTimeout(openTimer.current);
    openTimer.current = setTimeout(() => {
      openTimer.current = null;
      caRef.current = nextCa;
      setBooted(false);
      setCa(nextCa);
    }, OPEN_DELAY_MS);
  }, []);

  const cancelPreview = useCallback(() => {
    if (openTimer.current) { clearTimeout(openTimer.current); openTimer.current = null; }
    if (caRef.current !== null && !closeTimer.current) {
      closeTimer.current = setTimeout(() => {
        closeTimer.current = null;
        caRef.current = null;
        setCa(null);
        setBooted(false);
      }, CLOSE_GRACE_MS);
    }
  }, []);

  const holdOpen = useCallback(() => {
    if (closeTimer.current) { clearTimeout(closeTimer.current); closeTimer.current = null; }
  }, []);

  const lightbox =
    ca !== null && typeof document !== 'undefined'
      ? createPortal(
          <div className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center">
            <div className="absolute inset-0 bg-black/70" />
            <div
              onMouseEnter={holdOpen}
              onMouseLeave={cancelPreview}
              className="pointer-events-auto relative flex h-[72vh] w-[78vw] max-w-5xl flex-col overflow-hidden rounded-lg border border-neutral-700 bg-neutral-950 shadow-2xl"
            >
              <div className="flex items-center justify-between gap-3 border-b border-neutral-800 px-3 py-1.5 text-[11px] text-neutral-500">
                <span className="truncate font-mono">{ca}</span>
                <span className="hidden shrink-0 text-neutral-600 sm:inline">
                  brand-new tokens may show an empty map while InsightX generates it
                </span>
                <a href={insightxUrl(ca)} target="_blank" rel="noreferrer" className="shrink-0 text-sky-400 hover:text-sky-300">
                  open in InsightX ↗
                </a>
              </div>
              <div className="relative flex-1">
                <iframe
                  key={ca} // fresh document per token — never reuse a stale one
                  src={insightxUrl(ca)}
                  onLoad={() => setBooted(true)}
                  className="absolute inset-0 h-full w-full"
                  sandbox="allow-scripts allow-same-origin allow-popups"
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
        )
      : null;

  return { requestPreview, cancelPreview, lightbox };
}
