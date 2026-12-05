let memoryUserToken = '';
let memoryDevToken = '';

export function setMemoryUserToken(token: string) {
  memoryUserToken = token;
}

export function setMemoryDevToken(token: string) {
  memoryDevToken = token;
}

export async function apiFetch<T = unknown>(
  url: string,
  options: RequestInit & { isDev?: boolean } = {}
): Promise<T> {
  const { isDev, headers, ...rest } = options;
  const finalHeaders = new Headers(headers);
  finalHeaders.set('X-Requested-With', 'XMLHttpRequest');
  if (!(rest.body instanceof FormData) && !finalHeaders.has('Content-Type')) {
    finalHeaders.set('Content-Type', 'application/json');
  }
  if (memoryUserToken) {
    finalHeaders.set('Authorization', `Bearer ${memoryUserToken}`);
  }
  if (isDev && memoryDevToken) {
    finalHeaders.set('X-Developer-Token', memoryDevToken);
  }

  const res = await fetch(url, {
    ...rest,
    credentials: 'include',
    headers: finalHeaders,
  });

  const contentType = res.headers.get('content-type') || '';
  const data = contentType.includes('application/json') ? await res.json() : await res.text();

  if (!res.ok) {
    const message =
      typeof data === 'object' && data && 'error' in data
        ? String((data as { error: string }).error)
        : `خطأ في الطلب (${res.status})`;
    const err = new Error(message) as Error & { status?: number; payload?: unknown };
    err.status = res.status;
    err.payload = data;
    throw err;
  }

  return data as T;
}
