import type { QualityResult } from '@scanner/core';

const LABELS: Record<string, string> = {
  top10: 'Top-10 holders < 15%', bundler: 'Bundler supply < 30%', phishing: 'Phishing supply < 30%',
  insiders: 'Insiders supply < 5%', holders: 'Holders > 500',
  freshWallets: 'Fresh wallets > 100 & rising', bundledWallets: 'Bundled wallets > 100 & rising',
  liquidity: 'Liquidity > $20K', volume: 'Volume 24h > $100K', txns: 'Txns 24h > 1500',
};
const ORDER = ['top10', 'bundler', 'phishing', 'insiders', 'holders', 'freshWallets', 'bundledWallets', 'liquidity', 'volume', 'txns'];

export default function QualityChecklist({ quality, statsAgeMs }: { quality: QualityResult; statsAgeMs: number | null }) {
  return (
    <div className="space-y-1 text-xs">
      <div className="flex items-center gap-2">
        <span className={
          quality.verdict === 'pass' ? 'text-emerald-400' : quality.verdict === 'fail' ? 'text-red-400' : 'text-neutral-500'
        }>
          {quality.verdict === 'pass' ? '✓ passes all criteria' : quality.verdict === 'fail' ? '✗ fails quality criteria' : '? partially checked'}
        </span>
        {statsAgeMs != null && <span className="text-neutral-600">gmgn data {Math.round(statsAgeMs / 60_000)}m old</span>}
        {(quality.redFlags.freshRatio || quality.redFlags.bundledRatio) && (
          <span className="text-red-400">
            {quality.redFlags.freshRatio && '🚩 fresh/holders > 40%'} {quality.redFlags.bundledRatio && '🚩 bundled/holders > 40%'}
          </span>
        )}
      </div>
      {ORDER.map((k) => {
        const c = quality.criteria[k as keyof QualityResult['criteria']];
        return (
          <div key={k} className="flex items-baseline justify-between gap-3">
            <span className={c.status === 'met' ? 'text-neutral-300' : c.status === 'violated' ? 'text-red-400' : 'text-neutral-500'}>
              {c.status === 'met' ? '✓' : c.status === 'violated' ? '✗' : '·'} {LABELS[k]}
            </span>
            <span className="text-right text-neutral-600">{c.detail}</span>
          </div>
        );
      })}
      <p className="pt-1 text-[10px] text-neutral-600">
        GMGN data is unofficial and may be unavailable; unchecked ≠ failed. Avg buy{' '}
        {quality.avgBuyUsd != null ? `$${quality.avgBuyUsd.toFixed(2)}` : '—'} (24h buy volume ÷ buys).
      </p>
    </div>
  );
}
