'use client';
import { useState } from 'react';

export default function CopyCA({ ca, compact = false }: { ca: string; compact?: boolean }) {
  const [copied, setCopied] = useState(false);
  const [failed, setFailed] = useState(false);
  async function copy(e: React.MouseEvent) {
    e.preventDefault();
    e.stopPropagation();
    try {
      await navigator.clipboard.writeText(ca);
      setCopied(true);
      setTimeout(() => setCopied(false), 1200);
    } catch {
      setFailed(true);
      setTimeout(() => setFailed(false), 1500);
    }
  }
  return (
    <button onClick={copy} title="Copy contract address"
      className={`rounded border border-neutral-700 text-neutral-400 hover:text-neutral-200 ${compact ? 'px-1 text-[10px]' : 'px-1.5 py-0.5 text-xs'}`}>
      {copied ? '✓ copied' : failed ? 'copy failed' : 'copy CA'}
    </button>
  );
}
