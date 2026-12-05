// Checked after every scenario, for everything the run created.
import { check, type Context } from './context';

export async function checkInvariants(ctx: Context) {
  console.log('invariants');

  if (ctx.applicants.length) {
    let overCharged = 0;
    for (const { applicationNo } of ctx.applicants) {
      const { captures, refunded } = (await ctx.send('GET', `${ctx.gateway}/_sim/references/${applicationNo}`)).body;
      // Ask the gateway, not our own tables: what matters is money actually taken.
      if (captures.length - refunded.length > 1) overCharged++;
    }
    check(overCharged === 0, `1: no applicant charged more than once (${ctx.applicants.length} checked)`);
  }

  for (const runId of ctx.allocationRuns) {
    const url = `${ctx.examops}/admin/allocation/runs/${runId}/verify`;
    const v = (await ctx.send('GET', url, undefined, ctx.adminToken)).body;
    check(v.overfilled === 0 && v.sharedSeats === 0, `2: no centre and shift over capacity (${v.assigned} seats checked)`);
    check(v.unseated === 0 && v.doubleSeated === 0, '3: every candidate holds exactly one seat');
  }

  for (const cohort of ctx.cardCohorts) {
    const url = `${ctx.examops}/admin/admit-cards/${cohort}/report`;
    const r = (await ctx.send('GET', url, undefined, ctx.adminToken)).body;
    check(r.missing === 0 && r.duplicates === 0, `8: one valid card per seated candidate (${r.ready} ready)`);
  }

  for (const examId of ctx.exams) {
    const get = async (path: string) =>
      (await ctx.send('GET', `${ctx.evaluation}/admin/exams/${examId}/${path}`, undefined, ctx.adminToken)).body;
    const s = await get('summary');
    check(s.images === s.filesListed && s.sheets === s.candidates && s.blockers.unscored === 0, `4: no sheet lost or scored twice (${s.sheets} sheets)`);
    const marks = (await get('marks')) as any[];
    check(
      marks.every((m) => m.imageSha256 && m.keyVersion && m.normalisationVersion),
      '5: every mark names its image, key version and normalisation version',
    );
  }

  const [first, second] = [await ctx.apply(), await ctx.apply()];
  const peek = await ctx.send('GET', `${ctx.api}/admin/applications/${second.applicationNo}`, undefined, first.token);
  const anonymous = await ctx.send('GET', `${ctx.api}/applications/me`);
  check(peek.status === 403 && anonymous.status === 401, "10: no access to another applicant's record");

  console.log('  --  6, 7 and 9: not checked end to end, results publication and notifications are not built yet');
}
