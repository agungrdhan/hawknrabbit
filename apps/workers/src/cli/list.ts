import { failedSafetyList, passedSafetyList, closeDb, getEnv } from '@scanner/core';

// Entrypoint: `npm run list -- [failed|passed]`
getEnv();
const mode = process.argv[2] ?? 'failed';
const fn = mode === 'passed' ? passedSafetyList : failedSafetyList;

fn()
  .then(async (rows) => {
    console.log(`${mode} safety (${rows.length}):`);
    for (const r of rows) {
      console.log(
        `  ${r.symbol.padEnd(8)} ${r.ca}  top10=${r.top10HolderPct?.toFixed(1) ?? '?'}%  ` +
        `${r.passed ? 'PASS' : 'FAIL: ' + r.failReasons.join('; ')}`,
      );
    }
    await closeDb();
    process.exit(0);
  })
  .catch(async (e) => { console.error(e); await closeDb(); process.exit(1); });
