import crypto from 'node:crypto';

interface CacheEntry<T> {
  data: T;
  expires: number;
}

export class SmartCache {
  private storage = new Map<string, CacheEntry<unknown>>();
  private inflight = new Map<string, Promise<unknown>>();
  private readonly maxEntries: number;

  constructor(maxEntries = 1000) {
    this.maxEntries = Math.max(50, maxEntries);
  }

  private pruneIfNeeded(): void {
    if (this.storage.size < this.maxEntries) return;
    const now = Date.now();
    for (const [k, v] of this.storage) {
      if (now >= v.expires) {
        this.storage.delete(k);
      }
    }
    while (this.storage.size >= this.maxEntries) {
      const oldestKey = this.storage.keys().next().value;
      if (oldestKey === undefined) break;
      this.storage.delete(oldestKey);
    }
  }

  set<T>(key: string, value: T, ttlSeconds = 300): void {
    if (this.storage.has(key)) {
      this.storage.delete(key);
    } else {
      this.pruneIfNeeded();
    }
    this.storage.set(key, {
      data: value,
      expires: Date.now() + ttlSeconds * 1000,
    });
  }

  get<T>(key: string): T | null {
    const item = this.storage.get(key);
    if (item && Date.now() < item.expires) {
      return item.data as T;
    }
    if (item) {
      this.storage.delete(key);
    }
    return null;
  }

  async getOrCompute<T>(
    key: string,
    ttlSeconds: number,
    compute: () => Promise<T>,
    options?: { force?: boolean; shouldCache?: (value: T) => boolean }
  ): Promise<T> {
    const force = Boolean(options?.force);
    if (!force) {
      const cached = this.get<T>(key);
      if (cached !== null) return cached;
      const pending = this.inflight.get(key);
      if (pending) return pending as Promise<T>;
    }

    const promise = compute()
      .then((value) => {
        const allowCache = options?.shouldCache ? options.shouldCache(value) : value !== null && value !== undefined;
        if (allowCache) {
          this.set(key, value, ttlSeconds);
        }
        return value;
      })
      .finally(() => {
        if (this.inflight.get(key) === promise) {
          this.inflight.delete(key);
        }
      });

    if (!force) {
      this.inflight.set(key, promise);
    }
    return promise;
  }

  size(): number {
    return this.storage.size;
  }

  clear(): void {
    this.storage.clear();
    this.inflight.clear();
  }

  generateAiKey(assetName: string, price: number, assetType = 'crypto', ticker = ''): string {
    let roundedPrice = 0;
    if (price > 0) {
      const magnitude = Math.pow(10, Math.floor(Math.log10(price)) - 1);
      roundedPrice = Math.round(price / magnitude) * magnitude;
    }
    const rawString = `${String(assetType || 'crypto').trim().toLowerCase()}_${String(ticker || '').trim().toUpperCase()}_${String(assetName || '').trim().toLowerCase()}_${roundedPrice}`;
    return crypto.createHash('md5').update(rawString).digest('hex');
  }
}

export const marketCache = new SmartCache();
