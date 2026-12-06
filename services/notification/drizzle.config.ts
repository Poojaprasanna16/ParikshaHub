import { defineConfig } from 'drizzle-kit';

export default defineConfig({
  dialect: 'postgresql',
  schema: ['./src/schema.ts', '../../packages/shared/src/schema.ts'],
  out: './drizzle',
});
