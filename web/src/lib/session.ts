export type Who = 'applicant' | 'staff';

export const token = (who: Who) => sessionStorage.getItem(who) ?? '';
export const signIn = (who: Who, value: string) => sessionStorage.setItem(who, value);
export const signOut = (who: Who) => sessionStorage.removeItem(who);

export interface Staff {
  name: string;
  department: string;
  /** Decided by the server. Here it only chooses what to show. */
  permissions: string[];
}

export const staffInfo = (): Staff | undefined => JSON.parse(sessionStorage.getItem('staff-info') ?? 'null') ?? undefined;
export const saveStaff = ({ token: value, ...info }: Staff & { token: string }) => {
  sessionStorage.setItem('staff-info', JSON.stringify(info));
  signIn('staff', value);
};
export const can = (permission: string) => staffInfo()?.permissions.includes(permission) ?? false;

export const DEPARTMENT_NAMES: Record<string, string> = {
  admin: 'Administrator',
  applications: 'Applications and Finance',
  allocation: 'Examination Centres',
  evaluation: 'Evaluation',
  publication: 'Result Publication',
};
