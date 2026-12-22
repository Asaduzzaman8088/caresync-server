import cookieParser from 'cookie-parser';
import cors from 'cors';
import express, { type Express, type RequestHandler } from 'express';
import helmet from 'helmet';
import { env } from './config/env';
import { errorHandler, notFoundHandler } from './middleware/errorHandler';
import { generalRateLimiter } from './middleware/rateLimiter';
import { paymentsWebhookHandler } from './modules/payments/payments.routes';
import { apiRouter } from './routes';
import { ApiError } from './utils/ApiError';

export function createApp(prepareRequest?: RequestHandler): Express {
  const app = express();

  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(helmet());

  app.use(
    cors({
      origin: (origin, callback) => {
        if (!origin || env.corsOrigins.includes(origin)) {
          callback(null, true);
          return;
        }
        callback(new ApiError(403, 'CORS_NOT_ALLOWED', 'Origin is not allowed'));
      },
      credentials: true,
    }),
  );

  if (prepareRequest) app.use('/api', prepareRequest);

  app.post(
    '/api/payments/webhook',
    express.raw({ type: 'application/json', limit: '1mb' }),
    paymentsWebhookHandler,
  );

  app.use(express.json({ limit: '1mb' }));
  app.use(express.urlencoded({ extended: false, limit: '1mb' }));
  app.use(cookieParser());

  app.get('/', (_req, res) => {
    res.json({ success: true, data: { name: 'CareSync API', health: '/api/health' } });
  });

  app.use('/api', generalRateLimiter, apiRouter);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

export { default } from './serverless';
