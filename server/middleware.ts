import cors from 'cors';
import type { Request, Response, NextFunction } from 'express';
import type { AssetType } from '../shared/types.ts';

export const ALLOWED_ASSET_TYPES = new Set<AssetType>(['crypto', 'stock', 'index', 'commodity']);

export function normalizeAssetType(raw: unknown, fallback: AssetType = 'crypto'): AssetType {
  const val = String(raw || '').trim().toLowerCase() as AssetType;
  return ALLOWED_ASSET_TYPES.has(val) ? val : fallback;
}

export function clampInt(raw: unknown, fallback: number, min: number, max: number): number {
  const parsed = Number.parseInt(String(raw ?? ''), 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(min, Math.min(max, parsed));
}

export function parsePositiveId(raw: unknown): number | null {
  const s = String(raw ?? '').trim();
  if (!/^\d+$/.test(s)) return null;
  const n = Number.parseInt(s, 10);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

export function parseAllowedOrigins(raw?: string): Set<string> {
  const out = new Set<string>();
  for (const part of String(raw || '').split(',')) {
    const trimmed = part.trim().replace(/\/+$/, '').toLowerCase();
    if (trimmed) out.add(trimmed);
  }
  return out;
}

function isLocalhostOrigin(origin: string): boolean {
  try {
    const u = new URL(origin);
    return u.hostname === 'localhost' || u.hostname === '127.0.0.1' || u.hostname === '::1';
  } catch {
    return false;
  }
}

export function isOriginAllowed(
  origin: string | undefined,
  reqHost: string | undefined,
  env: Record<string, string | undefined> = process.env
): boolean {
  if (!origin) return true;
  const normalized = origin.trim().replace(/\/+$/, '').toLowerCase();
  const allowlist = parseAllowedOrigins(env.CORS_ALLOWED_ORIGINS);
  if (allowlist.has('*') || allowlist.has(normalized)) return true;

  if (reqHost) {
    try {
      const originHost = new URL(origin).host.toLowerCase();
      const expectedHost = reqHost.split(',')[0].trim().toLowerCase();
      if (originHost === expectedHost) return true;
    } catch {
      return false;
    }
  }

  if (env.NODE_ENV !== 'production' && isLocalhostOrigin(origin)) {
    return true;
  }

  return false;
}

export function createCorsMiddleware() {
  return cors((req, callback) => {
    const origin = req.headers.origin;
    const hostHeader =
      (typeof req.headers['x-forwarded-host'] === 'string' && req.headers['x-forwarded-host']) ||
      (typeof req.headers.host === 'string' && req.headers.host) ||
      undefined;
    const allowed = isOriginAllowed(origin, hostHeader);
    callback(null, {
      origin: allowed,
      methods: ['GET', 'POST', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization'],
    });
  });
}

interface RateBucket {
  count: number;
  resetAt: number;
}

export interface RateLimiterOptions {
  windowMs: number;
  maxRequests: number;
  message?: string;
  maxKeys?: number;
}

export function createRateLimiter(options: RateLimiterOptions) {
  const buckets = new Map<string, RateBucket>();
  const windowMs = Math.max(1000, options.windowMs);
  const maxRequests = Math.max(1, options.maxRequests);
  const maxKeys = Math.max(100, options.maxKeys ?? 5000);
  const message =
    options.message || 'Previše zahteva u kratkom roku. Sačekajte trenutak pa pokušajte ponovo.';

  const check = (key: string, nowMs = Date.now()): { allowed: boolean; retryAfterSec: number } => {
    const existing = buckets.get(key);
    if (!existing || nowMs >= existing.resetAt) {
      if (!existing && buckets.size >= maxKeys) {
        for (const [k, v] of buckets) {
          if (nowMs >= v.resetAt) buckets.delete(k);
        }
        if (buckets.size >= maxKeys) {
          const oldest = buckets.keys().next().value;
          if (oldest !== undefined) buckets.delete(oldest);
        }
      }
      buckets.set(key, { count: 1, resetAt: nowMs + windowMs });
      return { allowed: true, retryAfterSec: Math.ceil(windowMs / 1000) };
    }

    if (existing.count >= maxRequests) {
      return {
        allowed: false,
        retryAfterSec: Math.max(1, Math.ceil((existing.resetAt - nowMs) / 1000)),
      };
    }

    existing.count += 1;
    return {
      allowed: true,
      retryAfterSec: Math.max(1, Math.ceil((existing.resetAt - nowMs) / 1000)),
    };
  };

  const middleware = (req: Request, res: Response, next: NextFunction) => {
    const forwarded = req.headers['x-forwarded-for'];
    const rawIp =
      (typeof forwarded === 'string' ? forwarded.split(',')[0].trim() : '') ||
      req.ip ||
      req.socket?.remoteAddress ||
      'unknown';
    const result = check(rawIp);
    if (!result.allowed) {
      res.setHeader('Retry-After', String(result.retryAfterSec));
      return res.status(429).json({ detail: message });
    }
    return next();
  };

  return { middleware, check, clear: () => buckets.clear() };
}
