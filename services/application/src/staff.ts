// Staff sign-in and the accounts the super administrator creates.
import express, { Router } from 'express';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { checkPassword, DEPARTMENTS, hashPassword, HttpError, issueToken, permissionsOf, permit, type Db, type Role } from '@ph/shared';
import { staffUsers } from './schema';

// Short, because other services cannot see that an account has been disabled.
const DEPARTMENT_TOKEN_HOURS = 1;

const account = z.object({
  username: z.string().regex(/^[a-z][a-z0-9._-]{2,30}$/, 'use 3 to 31 small letters, digits, dots or hyphens'),
  name: z.string().trim().min(2).max(100),
  department: z.enum(DEPARTMENTS),
  password: z.string().min(8).max(100),
});

export function staffRoutes(options: { db: Db; tokenSecret: string; adminPassword: string }): express.Router {
  const { db, tokenSecret, adminPassword } = options;
  const router = Router();
  const session = (role: Role, username: string, name: string, hours?: number) => ({
    token: issueToken(tokenSecret, { role, subject: username }, hours),
    name,
    department: role,
    permissions: permissionsOf(role),
  });

  router.post('/admin/sessions', async (req, res) => {
    const input = z.object({ username: z.string(), password: z.string() }).parse(req.body);
    if (input.username === 'admin') {
      if (input.password !== adminPassword) throw new HttpError(401, 'wrong username or password');
      return void res.json(session('admin', 'admin', 'Administrator'));
    }
    const [user] = await db.select().from(staffUsers).where(eq(staffUsers.username, input.username));
    if (!user?.active || !(await checkPassword(input.password, user.passwordHash))) {
      throw new HttpError(401, 'wrong username or password');
    }
    res.json(session(user.department, user.username, user.name, DEPARTMENT_TOKEN_HOURS));
  });

  const manage = permit(tokenSecret, 'staff.manage');
  const visible = {
    username: staffUsers.username,
    name: staffUsers.name,
    department: staffUsers.department,
    active: staffUsers.active,
  };

  router.get('/admin/staff', manage, async (_req, res) => {
    res.json(await db.select(visible).from(staffUsers).orderBy(staffUsers.username));
  });

  router.post('/admin/staff', manage, async (req, res) => {
    const { password, ...input } = account.parse(req.body);
    if (input.username === 'admin') throw new HttpError(409, 'that username is taken');
    const [created] = await db
      .insert(staffUsers)
      .values({ ...input, passwordHash: await hashPassword(password) })
      .onConflictDoNothing()
      .returning(visible);
    if (!created) throw new HttpError(409, 'that username is taken');
    res.status(201).json(created);
  });

  router.post('/admin/staff/:username/active', manage, async (req, res) => {
    const { active } = z.object({ active: z.boolean() }).parse(req.body);
    const [changed] = await db
      .update(staffUsers)
      .set({ active })
      .where(eq(staffUsers.username, String(req.params.username)))
      .returning(visible);
    if (!changed) throw new HttpError(404, 'no such account');
    res.json(changed);
  });

  return router;
}

/** One ready account per department, for the demo. A password already set is kept. */
export async function seedDemoStaff(db: Db, password: string) {
  const demo = [
    { username: 'applications', name: 'Anjali Sharma', department: 'applications' },
    { username: 'centres', name: 'Rajesh Iyer', department: 'allocation' },
    { username: 'evaluation', name: 'Meera Nair', department: 'evaluation' },
    { username: 'publication', name: 'Vikram Singh', department: 'publication' },
  ] as const;
  const passwordHash = await hashPassword(password);
  for (const d of demo) {
    await db
      .insert(staffUsers)
      .values({ ...d, passwordHash })
      .onConflictDoUpdate({ target: staffUsers.username, set: { name: d.name } });
  }
}
