export class ApiError extends Error {
  status: number;
  rows: Array<{ index: number; message: string }>;
  client: { id: string; fullName: string } | null;

  constructor(
    status: number,
    message: string,
    rows: Array<{ index: number; message: string }> = [],
    client: { id: string; fullName: string } | null = null,
  ) {
    super(message);
    this.status = status;
    this.rows = rows;
    this.client = client;
  }
}

function apiOrigin(): string {
  if (typeof window !== 'undefined') return '';
  return (process.env.NEXT_PUBLIC_API_URL ?? '').trim().replace(/\/$/, '');
}

async function readResponse(path: string, init?: RequestInit): Promise<Response> {
  try {
    return await fetch(`${apiOrigin()}${path}`, init);
  } catch {
    throw new ApiError(0, 'אין חיבור לרשת. נסו שוב.');
  }
}

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await readResponse(path, {
    ...init,
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });
  const body = (await response.json().catch(() => ({}))) as {
    error?: string;
    rows?: Array<{ index: number; message: string }>;
    client?: { id?: string; fullName?: string };
  };
  if (response.status === 401 && !path.startsWith('/api/auth/login') && typeof window !== 'undefined') {
    if (window.location.pathname !== '/') {
      window.location.href = '/';
    }
  }
  if (!response.ok) {
    const client =
      body.client && typeof body.client.id === 'string' && typeof body.client.fullName === 'string'
        ? { id: body.client.id, fullName: body.client.fullName }
        : null;
    throw new ApiError(response.status, body.error ?? 'הבקשה נכשלה', Array.isArray(body.rows) ? body.rows : [], client);
  }
  return body as T;
}

export interface ImportStreamEvent {
  type: 'progress' | 'result' | 'error';
  stage?: string;
  label?: string;
  done?: number;
  total?: number;
  percent?: number;
  message?: string;
  detail?: string;
  preview?: unknown;
  summary?: unknown;
}

export async function apiFormNdjson(path: string, body: FormData, onEvent: (event: ImportStreamEvent) => void): Promise<void> {
  const response = await readResponse(path, {
    method: 'POST',
    body,
    credentials: 'include',
    headers: { Accept: 'application/x-ndjson' },
  });
  const type = response.headers.get('content-type') ?? '';
  if (!type.includes('ndjson')) {
    const payload = (await response.json().catch(() => ({}))) as { error?: string };
    if (response.status === 401 && typeof window !== 'undefined' && window.location.pathname !== '/') {
      window.location.href = '/';
    }
    if (!response.ok) throw new ApiError(response.status, payload.error ?? 'הבקשה נכשלה');
    onEvent({ type: 'result', ...payload });
    return;
  }
  if (!response.body) throw new ApiError(response.status, 'הבקשה נכשלה');
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let saw = false;
  const take = (line: string) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    saw = true;
    onEvent(JSON.parse(trimmed) as ImportStreamEvent);
  };
  while (true) {
    const chunk = await reader.read();
    if (chunk.done) break;
    buffer += decoder.decode(chunk.value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() ?? '';
    for (const line of lines) take(line);
  }
  if (buffer) take(buffer);
  if (!saw) throw new ApiError(response.status, 'הייבוא נעצר באמצע');
}

export async function apiForm<T>(path: string, body: FormData): Promise<T> {
  const response = await readResponse(path, {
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
  const response = await readResponse(path, { method: 'POST', body, credentials: 'include' });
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
  const response = await readResponse(path, { credentials: 'include' });
  if (response.status === 401 && typeof window !== 'undefined' && window.location.pathname !== '/') {
    window.location.href = '/';
  }
  if (!response.ok) {
    const payload = (await response.json().catch(() => ({}))) as { error?: string };
    throw new ApiError(response.status, payload.error ?? 'הבקשה נכשלה');
  }
  await saveBlob(response, filename);
}
