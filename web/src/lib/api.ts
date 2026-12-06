import { signOut, token, type Who } from './session';

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

interface Options {
  as?: Who;
  method?: string;
  body?: unknown;
  file?: File;
}

async function send(path: string, { as, method, body, file }: Options) {
  const res = await fetch(`/api${path}`, {
    method: method ?? (body === undefined && !file ? 'GET' : 'POST'),
    headers: {
      'content-type': file?.type ?? 'application/json',
      ...(as && { authorization: `Bearer ${token(as)}` }),
    },
    body: file ?? (body === undefined ? undefined : JSON.stringify(body)),
  });
  if (res.ok) return res;

  // An expired sign-in sends the person back to the start.
  if (res.status === 401 && as && token(as)) {
    signOut(as);
    location.assign(as === 'staff' ? '/staff/login' : '/');
  }
  const data = await res.json().catch(() => ({}));
  const field = data.issues?.[0];
  throw new ApiError(res.status, field ? `${field.path.join('.')}: ${field.message}` : (data.error ?? `request failed (${res.status})`));
}

export const request = async <T = any>(path: string, options: Options = {}): Promise<T> => (await send(path, options)).json();

/** Fetches a protected image and returns a link the page can show. */
export const imageUrl = async (path: string, as: Who) => URL.createObjectURL(await (await send(path, { as })).blob());

export async function download(path: string, as: Who, filename: string) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(await (await send(path, { as })).blob());
  link.download = filename;
  link.click();
  URL.revokeObjectURL(link.href);
}
