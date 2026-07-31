import { getDb } from '../db/client.js';
import { scoreHistory } from '../db/schema.js';
import type { ScoreResult } from '../scoring/score.js';

export async function insertScore(tokenCa: string, ts: Date, r: ScoreResult): Promise<void> {
  await getDb().insert(scoreHistory).values({
    tokenCa,
    ts,
    conviction: r.conviction,
    subScores: r.subScores,
    availability: r.availability,
    completeness: r.completeness,
    gates: r.gates,
    marketMultiplier: r.marketMultiplier,
    hardFail: r.hardFail,
    configVersion: r.configVersion,
  });
}
