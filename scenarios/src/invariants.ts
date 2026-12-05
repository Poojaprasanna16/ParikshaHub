// Checked after every scenario, for every applicant the run created.
import { check, type Context } from './context';

export async function checkInvariants(ctx: Context) {
  console.log('invariants');

  let overCharged = 0;
  for (const { applicationNo } of ctx.applicants) {
    const { captures, refunded } = (await ctx.send('GET', `${ctx.gateway}/_sim/references/${applicationNo}`)).body;
    // Ask the gateway, not our own tables: what matters is money actually taken.
    if (captures.length - refunded.length > 1) overCharged++;
  }
  check(overCharged === 0, `1: no applicant charged more than once (${ctx.applicants.length} checked)`);

  const [first, second] = ctx.applicants.length > 1 ? ctx.applicants : [ctx.applicants[0]!, await ctx.apply()];
  const peek = await ctx.send('GET', `${ctx.api}/admin/applications/${second!.applicationNo}`, undefined, first!.token);
  const anonymous = await ctx.send('GET', `${ctx.api}/applications/me`);
  check(peek.status === 403 && anonymous.status === 401, "10: no access to another applicant's record");

  console.log('  --  2 to 9: not checked, the features they cover are not built yet');
}
