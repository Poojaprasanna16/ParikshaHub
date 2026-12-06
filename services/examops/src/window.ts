// Seating and admit cards wait for the application window to close. The date
// lives in the application service, so it is asked for over HTTP.
import { HttpError } from '@ph/shared';

export const httpWindowClosed = (applicationUrl: string) => async (): Promise<boolean> => {
  try {
    const res = await fetch(`${applicationUrl}/settings`, { signal: AbortSignal.timeout(3000) });
    if (!res.ok) throw new Error(`answered ${res.status}`);
    return !((await res.json()) as { open: boolean }).open;
  } catch {
    // When unsure, do not go ahead: making seating final cannot be undone.
    throw new HttpError(503, 'cannot check the application window right now, try again');
  }
};
