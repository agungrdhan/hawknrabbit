/** Shared row avatar (image, falls back to a symbol-initial badge on load error).
 *  Split out from DashboardTable (M4 minor) so /watchlist — which never touches recharts —
 *  doesn't have to import DashboardTable's module graph just to render an avatar. */
export function TokenAvatar({ imageUrl, symbol }: { imageUrl: string | null; symbol: string }) {
  return (
    <>
      {imageUrl && (
        <img
          src={imageUrl}
          alt=""
          className="h-6 w-6 rounded-full flex-shrink-0"
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={(e) => {
            e.currentTarget.style.display = 'none';
            e.currentTarget.nextElementSibling?.classList.remove('hidden');
          }}
        />
      )}
      <div
        className={`h-6 w-6 rounded-full bg-neutral-800 border border-neutral-700 grid place-items-center text-[10px] text-neutral-400 flex-shrink-0 ${imageUrl ? 'hidden' : ''}`}
      >
        {symbol[0] ?? '?'}
      </div>
    </>
  );
}
