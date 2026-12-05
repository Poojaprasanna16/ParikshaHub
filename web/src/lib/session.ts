export type Who = 'applicant' | 'staff';

export const token = (who: Who) => sessionStorage.getItem(who) ?? '';
export const signIn = (who: Who, value: string) => sessionStorage.setItem(who, value);
export const signOut = (who: Who) => sessionStorage.removeItem(who);
