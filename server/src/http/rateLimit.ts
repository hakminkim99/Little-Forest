import type { NextFunction, Request, Response } from 'express';

/**
 * 아주 단순한 IP 별 요청 제한 (고정 시간 창). 초대 토큰을 마구 대입해 보는 공격을 늦춘다.
 * 서버 한 대 기준 (메모리). 여러 대로 늘리면 Redis 등으로 바꾼다.
 */
export function rateLimit(options: { windowMs: number; max: number }) {
  const hits = new Map<string, { count: number; resetAt: number }>();
  return (req: Request, res: Response, next: NextFunction) => {
    const now = Date.now();
    const key = req.ip ?? 'unknown';
    let entry = hits.get(key);
    if (!entry || entry.resetAt <= now) {
      entry = { count: 0, resetAt: now + options.windowMs };
      hits.set(key, entry);
      if (hits.size > 10_000) for (const [k, v] of hits) if (v.resetAt <= now) hits.delete(k);
    }
    entry.count++;
    if (entry.count > options.max) {
      res.setHeader('Retry-After', String(Math.ceil((entry.resetAt - now) / 1000)));
      res.status(429).json({ error: '요청이 너무 많아요. 잠시 후 다시 시도해 주세요.', code: 'rate_limited' });
      return;
    }
    next();
  };
}
