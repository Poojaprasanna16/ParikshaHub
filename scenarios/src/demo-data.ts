// Fills a running system with believable applicants, through the same public
// API a real person uses. The same seed gives the same people, so running it
// twice adds nobody new.
import { indianName } from '@ph/shared';
import type { Context } from './context';

const CATEGORIES = [
  ...Array(45).fill('GEN'),
  ...Array(30).fill('OBC'),
  ...Array(12).fill('SC'),
  ...Array(6).fill('ST'),
  ...Array(7).fill('PWD'),
];

export async function demoData(ctx: Context, count = 10) {
  const made = { registered: 0, applied: 0, paid: 0, existing: 0, failed: 0 };

  for (let i = 0; i < count; i++) {
    // Every random draw for this person is made first, in a fixed order, so what
    // the server answers can never change who the next person is.
    const category: string = CATEGORIES[ctx.int(0, CATEGORIES.length - 1)]!;
    const first = ctx.int(1, 30);
    const second = ((first + ctx.int(1, 28)) % 30) + 1;
    const person = {
      aadhaarNumber: `${ctx.int(2, 9)}${String(ctx.int(0, 99_999)).padStart(5, '0')}${String(ctx.int(0, 999_999)).padStart(6, '0')}`,
      name: indianName(ctx.int(0, 2399)),
      dateOfBirth: `${ctx.int(1988, 2005)}-${String(ctx.int(1, 12)).padStart(2, '0')}-${String(ctx.int(1, 28)).padStart(2, '0')}`,
      phone: `${ctx.int(6, 9)}${String(ctx.int(0, 999_999_999)).padStart(9, '0')}`,
      password: 'demo-password',
    };
    const email = `${person.name.toLowerCase().replace(/[^a-z]+/g, '.').replace(/^\.|\.$/g, '')}${ctx.int(1, 99)}@example.test`;
    const [needsGround, needsScribe, willPay] = [ctx.int(1, 100), ctx.int(1, 100), ctx.int(1, 10)];
    const disabled = category === 'PWD';
    const third = [1, 2, 3, 4, 5].map((k) => ((second + k * 7) % 30) + 1).find((d) => d !== first && d !== second)!;

    const account = await ctx.send('POST', `${ctx.api}/registrations`, { ...person, email });
    if (account.status === 409) {
      made.existing++;
      continue;
    }
    if (account.status !== 201) {
      console.error(`could not register: ${account.status} ${JSON.stringify(account.body)}`);
      made.failed++;
      continue;
    }
    made.registered++;

    // A few people register and never apply.
    if (i % 13 === 0) continue;
    const applied = await ctx.send(
      'POST',
      `${ctx.api}/applications/me`,
      {
        category,
        districtPreferences: [first, second, third],
        needsGroundFloor: disabled ? needsGround <= 60 : needsGround <= 3,
        needsScribe: disabled ? needsScribe <= 30 : needsScribe <= 1,
      },
      account.body.token,
    );
    if (applied.status !== 201) {
      console.error(`could not apply: ${applied.status} ${JSON.stringify(applied.body)}`);
      made.failed++;
      continue;
    }
    made.applied++;

    // Most pay; some leave it for later.
    if (applied.body.feeStatus === 'unpaid' && willPay <= 7) {
      const paid = await ctx.send('POST', `${ctx.api}/applications/me/pay`, undefined, account.body.token);
      if (paid.body.outcome === 'paid') made.paid++;
    }
  }

  console.log(made);
  console.log("Demo applicants sign in with their application number and the password 'demo-password'.");
}
