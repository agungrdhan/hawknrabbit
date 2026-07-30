'use client';
import { useState } from 'react';

export default function CopyCA({ ca, compact = false }: { ca: string; compact?: boolean }) {
  const [copied, setCopied] = useState(false);
  async function copy(e: React.MouseEvent) {
    e.preventDefault();
    e.stopPropagation();
    await navigator.clipboard.writeText(ca);
    setCopied(true);
    setTimeout(() => setCopied(false), 1200);
  }
  return (
    <button onClick={copy} title="Copy contract address"
      className={`rounded border border-neutral-700 text-neutral-400 hover:text-neutral-200 ${compact ? 'px-1 text-[10px]' : 'px-1.5 py-0.5 text-xs'}`}>
      {copied ? '✓ copied' : 'copy CA'}
    </button>
  );
}
