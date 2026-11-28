export type Fetch = typeof fetch;

export class UpstreamError extends Error {}

export async function request(fetchImpl: Fetch, url: string, init: RequestInit = {}, timeoutMs = 10_000) {
  let res: Response;
  try {
    res = await fetchImpl(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
  } catch (error) {
    throw new UpstreamError(`Сервис ${new URL(url).host} недоступен: ${(error as Error).message}`);
  }
  if (!res.ok) throw new UpstreamError(`Сервис ${new URL(url).host} ответил HTTP ${res.status}`);
  return res;
}

export class TtlCache<V> {
  readonly #items = new Map<string, { value: V; expires: number }>();
  constructor(private readonly ttlMs: number) {}

  async get(key: string, load: () => Promise<V>): Promise<V> {
    const hit = this.#items.get(key);
    if (hit && hit.expires > Date.now()) return hit.value;
    const value = await load();
    this.#items.set(key, { value, expires: Date.now() + this.ttlMs });
    return value;
  }
}
