import { usd, freshness } from '@/lib/format';

const ORDER = ['ath', 'drawdown', 'top10', 'dev', 'insiders', 'snipers', 'holders', 'rug', 'phishing', 'bundler', 'fees', 'liquidity', 'volume2d', 'higherLow', 'maStructure'];
const LABELS: Record<string, string> = {
  ath: 'ATH mcap > $750K', drawdown: 'Down 80–85% from ATH', top10: 'Top-10 holders < 20%',
  dev: 'Dev holding = 0%', insiders: 'Insiders = 0%', snipers: 'Snipers < 45%', holders: 'Holders > 850',
  rug: 'Dev rug history < 50%', phishing: 'Phishing < 25%', bundler: 'Bundler < 25%',
  fees: 'Total fees > 50 SOL', liquidity: 'Liquidity > $20K', volume2d: 'Volume 2d > $70K',
  higherLow: 'Mostly higher lows (recent window)', maStructure: '≥80% of closes above MA20/50',
};

interface PostDumpCriterion { status: 'met' | 'violated' | 'unchecked'; detail: string }
interface AthRef { source: 'gmgn' | 'observed'; mcap: number }
export interface PostDumpCheckRow { status: string; criteria: unknown; athRef: unknown; windowH: number; ts: Date }

function isPostDumpCriterion(x: unknown): x is PostDumpCriterion {
  if (!x || typeof x !== 'object') return false;
  const o = x as Record<string, unknown>;
  return (o.status === 'met' || o.status === 'violated' || o.status === 'unchecked') && typeof o.detail === 'string';
}

/** Defends against malformed/legacy `criteria` jsonb -- a shape mismatch renders a fallback
 *  instead of crashing the page (same approach as the token page's `validConditions`). */
function validCriteria(c: unknown): Record<string, PostDumpCriterion> | null {
  if (!c || typeof c !== 'object') return null;
  const obj = c as Record<string, unknown>;
  for (const k of ORDER) {
    if (!isPostDumpCriterion(obj[k])) return null;
  }
  return obj as Record<string, PostDumpCriterion>;
}

function validAthRef(a: unknown): AthRef | null {
  if (!a || typeof a !== 'object') return null;
  const o = a as Record<string, unknown>;
  if ((o.source === 'gmgn' || o.source === 'observed') && typeof o.mcap === 'number') {
    return { source: o.source, mcap: o.mcap };
  }
  return null;
}

export default function PostDumpChecklist({ check }: { check: PostDumpCheckRow | null }) {
  if (!check) {
    return <p className="text-xs text-neutral-500">No post-dump check yet (detector cycles ~10min).</p>;
  }
  const criteria = validCriteria(check.criteria);
  const athRef = validAthRef(check.athRef);
  const age = freshness(check.ts.toISOString());

  return (
    <div className="space-y-1 text-xs">
      <div className="flex items-center gap-2">
        <span className={
          check.status === 'pass' ? 'text-emerald-400' : check.status === 'fail' ? 'text-red-400' : 'text-neutral-500'
        }>
          {check.status === 'pass' ? '✓ passes all criteria' : check.status === 'fail' ? '✗ fails post-dump criteria' : '? partially checked'}
        </span>
        {athRef && <span className="text-neutral-600">ath ref: {athRef.source} {usd(athRef.mcap)}</span>}
        <span className="text-neutral-600">checked {age.label}</span>
      </div>
      {criteria ? (
        ORDER.map((k) => {
          const c = criteria[k];
          return (
            <div key={k} className="flex items-baseline justify-between gap-3">
              <span className={c.status === 'met' ? 'text-neutral-300' : c.status === 'violated' ? 'text-red-400' : 'text-neutral-500'}>
                {c.status === 'met' ? '✓' : c.status === 'violated' ? '✗' : '·'} {LABELS[k]}
              </span>
              <span className="text-right text-neutral-600">{c.detail}</span>
            </div>
          );
        })
      ) : (
        <p className="text-xs text-neutral-600">Criteria data for this check is malformed — skipping detail.</p>
      )}
      <p className="pt-1 text-[10px] text-neutral-600">
        GMGN-sourced criteria (top10/dev/insiders/snipers/rug/phishing/bundler/fees/holders) render unchecked, not
        failed, when GMGN is unavailable. Higher-low/MA structure run over hourly price buckets from this
        token&apos;s own history, window {check.windowH}h.
      </p>
      <p className="text-[10px] text-neutral-600">
        &quot;observed&quot; ATH is a monotonic high-water mark that may still understate a token&apos;s true
        peak for tokens tracked less than ~14 days.
      </p>
    </div>
  );
}
