import type { Vendor } from './dispatch';

/** Talks to the SMS and WhatsApp vendors (simulators here) over HTTP. */
export function httpVendor(baseUrl: string): Vendor {
  const call = (path: string, init?: RequestInit) => fetch(`${baseUrl}${path}`, { ...init, signal: AbortSignal.timeout(4000) });
  return {
    async send(channel, key, to, text) {
      const res = await call(`/${channel}/send`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ key, to, text }) });
      if (res.status === 429) return 'busy';
      if (!res.ok) throw new Error(`${channel} vendor answered ${res.status}`);
      return (await res.json()) as { id: string };
    },
    async status(channel, id) {
      const res = await call(`/${channel}/messages/${encodeURIComponent(id)}`);
      if (!res.ok) return 'unknown';
      return ((await res.json()) as { state: string }).state === 'delivered' ? 'delivered' : 'unknown';
    },
    async byKey(channel, key) {
      const res = await call(`/${channel}/by-key/${encodeURIComponent(key)}`);
      if (res.status === 404) return undefined;
      if (!res.ok) throw new Error(`${channel} vendor answered ${res.status}`);
      return (await res.json()) as { id: string };
    },
  };
}
