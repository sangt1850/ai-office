export async function api<T>(path: string, opts?: RequestInit): Promise<T> {
  const headers: Record<string, string> = { ...opts?.headers as Record<string, string> };

  // Only set Content-Type for requests that have a body
  if (opts?.body) {
    headers['Content-Type'] ??= 'application/json';
  }

  const res = await fetch(path, { ...opts, headers });

  if (!res.ok) throw new Error(await res.text());

  // Handle 204 No Content (DELETE responses)
  if (res.status === 204) return undefined as T;

  return res.json() as Promise<T>;
}
