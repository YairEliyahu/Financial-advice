import { cookies } from 'next/headers';

const backend = (process.env.BACKEND_API_URL ?? '').trim().replace(/\/$/, '');

export async function serverApi<T>(path: string): Promise<T | null> {
  if (!backend) return null;
  try {
    const jar = await cookies();
    const cookie = jar
      .getAll()
      .map((item) => `${item.name}=${item.value}`)
      .join('; ');
    if (!cookie) return null;
    const response = await fetch(`${backend}${path}`, {
      headers: { cookie, accept: 'application/json' },
      cache: 'no-store',
    });
    if (!response.ok) return null;
    return (await response.json()) as T;
  } catch {
    return null;
  }
}
