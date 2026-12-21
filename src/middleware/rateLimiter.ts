import { rateLimit } from 'express-rate-limit';
import { env } from '../config/env';

interface LimiterOptions {
  windowMs: number;
  limit: number;
}

function createLimiter({ windowMs, limit }: LimiterOptions) {
  return rateLimit({
    windowMs,
    limit,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    skip: () => env.isTest,
    handler: (_req, res) => {
      res.status(429).json({
        success: false,
        error: {
          code: 'TOO_MANY_REQUESTS',
          message: 'Too many requests, please try again later',
        },
      });
    },
  });
}

const FIFTEEN_MINUTES = 15 * 60 * 1000;

export const generalRateLimiter = createLimiter({ windowMs: FIFTEEN_MINUTES, limit: 300 });
export const authRateLimiter = createLimiter({ windowMs: FIFTEEN_MINUTES, limit: 30 });
export const aiRateLimiter = createLimiter({ windowMs: FIFTEEN_MINUTES, limit: 20 });
export const paymentRateLimiter = createLimiter({ windowMs: FIFTEEN_MINUTES, limit: 40 });
export const supportRateLimiter = createLimiter({ windowMs: FIFTEEN_MINUTES, limit: 5 });
