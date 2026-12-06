// Usage: run.ts <scenario number | all> [--seed N]
import { parseArgs } from 'node:util';
import { createContext } from './context';
import { demoData } from './demo-data';
import { loadResults } from './load-results';
import { checkInvariants } from './invariants';
import * as s01 from './s01-payment';
import * as s02 from './s02-allocation';
import * as s03 from './s03-centre-cancel';
import * as s04 from './s04-admit-cards';
import * as s05 from './s05-photo-change';
import * as s07 from './s07-uploads';
import * as s09 from './s09-objections';
import * as s10 from './s10-revised-key';
import * as s11 from './s11-crash';
import * as s12 from './s12-result-day';
import * as s13 from './s13-notifications';
import * as s14 from './s14-corrected-revision';
import * as s16 from './s16-corrupt-image';

const scenarios: Record<string, { title: string; run: typeof s01.run }> = { '1': s01, '2': s02, '3': s03, '4': s04, '5': s05, '7': s07, '9': s09, '10': s10, '11': s11, '12': s12, '13': s13, '14': s14, '16': s16 };

const { positionals, values } = parseArgs({ allowPositionals: true, options: { seed: { type: 'string' } } });
const which = positionals[0] ?? 'all';
const seed = values.seed ? Number(values.seed) : Date.now() % 1_000_000;
// `demo-data` fills the system with realistic applicants. It is not a scenario.
if (which === 'demo-data') {
  await demoData(createContext(values.seed ? Number(values.seed) : 1));
  process.exit(0);
}
if (which === 'load-results') {
  await loadResults(createContext(seed));
  process.exit(0);
}
const ids = which === 'all' ? Object.keys(scenarios) : [which];

let failed = 0;
for (const id of ids) {
  const scenario = scenarios[id];
  if (!scenario) {
    console.error(`scenario ${id} is not implemented; available: ${Object.keys(scenarios).join(', ')}`);
    process.exit(2);
  }
  console.log(`\nscenario ${id}: ${scenario.title} (seed ${seed})`);
  try {
    const ctx = createContext(seed);
    await scenario.run(ctx);
    await checkInvariants(ctx);
    console.log(`scenario ${id} PASSED`);
  } catch (err) {
    failed++;
    console.error(err instanceof Error ? err.message : err);
    console.log(`scenario ${id} FAILED`);
  }
}
process.exit(failed ? 1 : 0);
