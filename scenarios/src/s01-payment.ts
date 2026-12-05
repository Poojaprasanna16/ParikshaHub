import { check, type Context } from './context';

export const title = 'gateway times out, then sends the success callback twice, once an hour late';

export async function run(ctx: Context) {
  const applicant = await ctx.apply();
  await ctx.send('PUT', `${ctx.gateway}/_sim/faults/${applicant.applicationNo}`, { payMode: 'timeout' });

  const paid = await ctx.send('POST', `${ctx.api}/applications/me/pay`, undefined, applicant.token);
  check(paid.status === 202, 'pay request answers "pending" when the gateway times out');

  // An impatient applicant presses pay again.
  for (let i = ctx.int(1, 3); i > 0; i--) {
    await ctx.send('POST', `${ctx.api}/applications/me/pay`, undefined, applicant.token);
  }

  const { orderId } = (await ctx.admin(applicant.applicationNo)).orders[0];
  const callback = () => ctx.send('POST', `${ctx.gateway}/_sim/orders/${orderId}/callback`);

  check((await callback()).body.delivered, 'first success callback accepted');
  try {
    await ctx.send('POST', `${ctx.api}/admin/clock/advance`, { ms: 3_600_000 }, ctx.adminToken);
    check((await callback()).body.delivered, 'second callback, an hour later, accepted');
  } finally {
    await ctx.send('POST', `${ctx.api}/admin/clock/reset`, undefined, ctx.adminToken);
  }

  const state = await ctx.admin(applicant.applicationNo);
  check(state.feeStatus === 'paid', 'application is paid');
  check(state.orders.length === 1, 'exactly one order exists');
  check(state.confirmationEvents === 1, 'application confirmed exactly once');
}
