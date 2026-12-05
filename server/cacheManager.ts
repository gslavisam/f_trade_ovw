import crypto from 'node:crypto';

interface CacheEntry<T> {
  data: T;
  expires: number;
}

export class SmartCache {
  private storage = new Map<string, CacheEntry<unknown>>();

  set<T>(key: string, value: T, ttlSeconds = 300): void {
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

  generateAiKey(assetName: string, price: number): string {
    let roundedPrice = 0;
    if (price > 0) {
      const magnitude = Math.pow(10, Math.floor(Math.log10(price)) - 1);
      roundedPrice = Math.round(price / magnitude) * magnitude;
    }
    const rawString = `${assetName}_${roundedPrice}`;
    return crypto.createHash('md5').update(rawString).digest('hex');
  }
}

export const marketCache = new SmartCache();
