export async function request<T = any>(path: string, options: { token?: string; body?: unknown; method?: string } = {}) {
  const res = await fetch(`/api${path}`, {
    method: options.method ?? (options.body === undefined ? 'GET' : 'POST'),
    headers: {
      'content-type': 'application/json',
      ...(options.token && { authorization: `Bearer ${options.token}` }),
    },
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const field = data.issues?.[0];
    throw new Error(field ? `${field.path.join('.')}: ${field.message}` : (data.error ?? `request failed (${res.status})`));
  }
  return data as T;
}
