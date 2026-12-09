export class ApiError extends Error {
  status: number;
  rows: Array<{ index: number; message: string }>;

  constructor(status: number, message: string, rows: Array<{ index: number; message: string }> = []) {
    super(message);
    this.status = status;
    this.rows = rows;
  }
}

function apiOrigin(): string {
  if (typeof window !== 'undefined') return '';
  return (process.env.NEXT_PUBLIC_API_URL ?? '').trim().replace(/\/$/, '');
}

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${apiOrigin()}${path}`, {
    ...init,
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });
  const body = (await response.json().catch(() => ({}))) as { error?: string; rows?: Array<{ index: number; message: string }> };
  if (response.status === 401 && !path.startsWith('/api/auth/login') && typeof window !== 'undefined') {
    if (window.location.pathname !== '/') {
      window.location.href = '/';
    }
  }
  if (!response.ok) {
    throw new ApiError(response.status, body.error ?? 'הבקשה נכשלה', Array.isArray(body.rows) ? body.rows : []);
  }
  return body as T;
}

export async function apiForm<T>(path: string, body: FormData): Promise<T> {
  const response = await fetch(`${apiOrigin()}${path}`, {
    method: 'POST',
    body,
    credentials: 'include',
  });
  const payload = (await response.json().catch(() => ({}))) as { error?: string };
  if (response.status === 401 && typeof window !== 'undefined' && window.location.pathname !== '/') {
    window.location.href = '/';
  }
  if (!response.ok) {
    throw new ApiError(response.status, payload.error ?? 'הבקשה נכשלה');
  }
  return payload as T;
}

async function saveBlob(response: Response, filename: string): Promise<void> {
  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

export async function downloadForm(path: string, body: FormData, filename: string): Promise<void> {
  const response = await fetch(`${apiOrigin()}${path}`, { method: 'POST', body, credentials: 'include' });
  if (response.status === 401 && typeof window !== 'undefined' && window.location.pathname !== '/') {
    window.location.href = '/';
  }
  if (!response.ok) {
    const payload = (await response.json().catch(() => ({}))) as { error?: string };
    throw new ApiError(response.status, payload.error ?? 'הבקשה נכשלה');
  }
  await saveBlob(response, filename);
}

export async function downloadFile(path: string, filename: string): Promise<void> {
  const response = await fetch(`${apiOrigin()}${path}`, { credentials: 'include' });
  if (response.status === 401 && typeof window !== 'undefined' && window.location.pathname !== '/') {
    window.location.href = '/';
  }
  if (!response.ok) {
    const payload = (await response.json().catch(() => ({}))) as { error?: string };
    throw new ApiError(response.status, payload.error ?? 'הבקשה נכשלה');
  }
  await saveBlob(response, filename);
}
