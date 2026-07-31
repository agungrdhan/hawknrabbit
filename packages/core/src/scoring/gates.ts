import type { TokenSecurity } from '../types/domain.js';

export type GateStatus = 'pass' | 'fail' | 'unknown';

export interface GateConfig {
  /** Max allowed combined top-10 holder percentage (proxy for bundled+sniper supply). */
  maxTop10HolderPct: number;
}

export const DEFAULT_GATE_CONFIG: GateConfig = {
  maxTop10HolderPct: 25,
};

export interface GateResult {
  passed: boolean;    // true only if EVERY gate === 'pass'
  complete: boolean;  // true if NO gate === 'unknown'
  gates: {
    lp: GateStatus;
    mint: GateStatus;
    freeze: GateStatus;
    honeypot: GateStatus;
    supplyConcentration: GateStatus;
  };
  failReasons: string[];
  top10HolderPct: number | null;
}

function boolGate(value: boolean | null, favorableIsTrue = true): GateStatus {
  if (value === null) return 'unknown';
  const favorable = favorableIsTrue ? value === true : value === false;
  return favorable ? 'pass' : 'fail';
}

export function evaluateGates(sec: TokenSecurity, cfg: GateConfig): GateResult {
  const gates = {
    lp: boolGate(sec.lpBurnedOrLocked, true),
    mint: boolGate(sec.mintAuthorityRevoked, true),
    freeze: boolGate(sec.freezeAuthorityRevoked, true),
    honeypot: boolGate(sec.honeypot, false), // favorable when honeypot === false
    supplyConcentration:
      // Treat null OR malformed input (non-finite, <0, >100) as 'unknown' —
      // a hard gate must never read a corrupt value as favorable.
      sec.top10HolderPct === null ||
      !Number.isFinite(sec.top10HolderPct) ||
      sec.top10HolderPct < 0 ||
      sec.top10HolderPct > 100
        ? ('unknown' as GateStatus)
        : sec.top10HolderPct <= cfg.maxTop10HolderPct
          ? ('pass' as GateStatus)
          : ('fail' as GateStatus),
  };

  const failReasons: string[] = [];
  if (gates.lp === 'fail') failReasons.push('LP not locked or burned');
  if (gates.mint === 'fail') failReasons.push('mint authority not revoked');
  if (gates.freeze === 'fail') failReasons.push('freeze authority not revoked');
  if (gates.honeypot === 'fail') failReasons.push('honeypot behavior detected');
  if (gates.supplyConcentration === 'fail') {
    failReasons.push(
      `top-10 holders ${sec.top10HolderPct?.toFixed(1)}% exceeds ${cfg.maxTop10HolderPct}%`,
    );
  }

  const statuses = Object.values(gates);
  return {
    passed: statuses.every((s) => s === 'pass'),
    complete: statuses.every((s) => s !== 'unknown'),
    gates,
    failReasons,
    top10HolderPct: sec.top10HolderPct,
  };
}
