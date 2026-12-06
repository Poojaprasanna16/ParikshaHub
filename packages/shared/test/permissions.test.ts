import { describe, expect, it } from 'vitest';
import { DEPARTMENTS, may, PERMISSIONS, type Permission } from '../src/auth';

describe('permissions', () => {
  const all = Object.keys(PERMISSIONS) as Permission[];

  it('gives the administrator everything and applicants and hubs nothing', () => {
    expect(all.every((p) => may('admin', p))).toBe(true);
    expect(all.some((p) => may('applicant', p) || may('hub', p))).toBe(false);
  });

  it('never lets one department both score sheets and publish results', () => {
    expect(DEPARTMENTS.filter((d) => may(d, 'sheets.manage') && may(d, 'results.publish'))).toEqual([]);
  });

  it('keeps account management and fault switches to the administrator', () => {
    expect(DEPARTMENTS.some((d) => may(d, 'staff.manage') || may(d, 'system.test') || may(d, 'settings.manage'))).toBe(false);
  });
});
