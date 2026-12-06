import { request } from './api';

export interface Window {
  /** Null when no closing date is set. */
  closesAt: string | null;
  open: boolean;
}

export const getWindow = () => request<Window>('/application/settings');
/** Month in words, so 6 December is never read as 12 June. */
export const when = (iso: string) =>
  new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });
