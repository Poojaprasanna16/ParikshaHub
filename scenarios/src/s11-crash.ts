import type { Context } from './context';
import * as revisedKey from './s10-revised-key';

export const title = 'a scoring worker crashes halfway through re-scoring';
export const run = (ctx: Context) => revisedKey.run(ctx, { crash: true });
