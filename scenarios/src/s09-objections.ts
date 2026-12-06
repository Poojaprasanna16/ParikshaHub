import { check, type Context } from './context';

export const title = 'objections are paid once each; upheld ones are refunded exactly once';
const OBJECTIONS = Number(process.env.SCENARIO_OBJECTIONS ?? 300);
const PER_PERSON = 3;

export async function run(ctx: Context) {
  const exam = `load-objections-${ctx.runId}`;
  const people = [];
  for (let i = 0; i < Math.ceil(OBJECTIONS / PER_PERSON); i += 25) {
    people.push(...(await Promise.all(Array.from({ length: Math.min(25, Math.ceil(OBJECTIONS / PER_PERSON) - i) }, () => ctx.apply('SC')))));
  }

  // Each person objects to three different questions out of twenty. Some press the button twice at once.
  const filed: { applicationNo: string; question: number }[] = [];
  const jobs: (() => Promise<unknown>)[] = [];
  for (const p of people) {
    const questions = new Set<number>();
    while (questions.size < PER_PERSON) questions.add(ctx.int(1, 20));
    for (const question of questions) {
      filed.push({ applicationNo: p.applicationNo, question });
      const file = () => ctx.send('POST', `${ctx.api}/applications/me/objections`, { examId: exam, question, claimedAnswer: 'BCDA'[ctx.int(0, 3)] }, p.token);
      jobs.push(async () => {
        const twice = ctx.int(1, 5) === 1;
        const results = await Promise.all(twice ? [file(), file()] : [file()]);
        for (const r of results) if (r.status !== 201) throw new Error(`objection not filed: ${r.status} ${JSON.stringify(r.body)}`);
      });
    }
  }
  for (let i = 0; i < jobs.length; i += 25) await Promise.all(jobs.slice(i, i + 25).map((j) => j()));
  console.log(`  --  ${filed.length} objections filed by ${people.length} candidates`);

  const summary = async () => (await ctx.send('GET', `${ctx.api}/admin/objections?examId=${exam}`, undefined, ctx.adminToken)).body;
  const s = await summary();
  const total = s.questions.reduce((n: number, q: any) => n + q.waiting, 0);
  check(total === filed.length && s.questions.every((q: any) => q.unpaid === 0), `all ${filed.length} objections are filed and paid`);

  // Experts decide: three questions upheld, the rest rejected. Each decision is sent twice at once.
  const upheldQuestions = new Set([3, 7, 11]);
  const questions = [...new Set(filed.map((f) => f.question))];
  for (const question of questions) {
    const decide = () => ctx.send('POST', `${ctx.api}/admin/objections/decide`, { examId: exam, question, upheld: upheldQuestions.has(question), reason: 'Decided by the subject experts' }, ctx.adminToken);
    await Promise.all([decide(), decide()]);
  }
  const after = await summary();
  const upheldCount = filed.filter((f) => upheldQuestions.has(f.question)).length;
  check(after.questions.every((q: any) => q.waiting === 0), 'every objection has been decided');
  check(after.refunds === upheldCount * 10_000, `refunds owed: ${upheldCount} upheld objections, Rs ${upheldCount * 100} (decided twice, owed once)`);

  // Refunds are sent by a background worker. Ask the gateway itself, not our tables.
  const state = async (f: { applicationNo: string; question: number }) =>
    (await ctx.send('GET', `${ctx.gateway}/_sim/references/${f.applicationNo}-OBJ-${f.question}`)).body as { captures: string[]; refunded: string[] };
  const deadline = Date.now() + 180_000;
  for (;;) {
    const states = await Promise.all(filed.map(state));
    const pending = filed.filter((f, i) => upheldQuestions.has(f.question) && states[i]!.refunded.length === 0);
    if (pending.length === 0) {
      check(states.every((st) => st.captures.length === 1), '1: every objection fee was captured exactly once');
      const refunds = states.map((st, i) => (upheldQuestions.has(filed[i]!.question) ? st.refunded.length : -st.refunded.length));
      check(refunds.every((n) => n === 1 || n === 0), `1: every upheld objection was refunded exactly once, no rejected one was (${upheldCount} refunds)`);
      break;
    }
    if (Date.now() > deadline) throw new Error(`${pending.length} upheld objections were not refunded in time`);
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
}
