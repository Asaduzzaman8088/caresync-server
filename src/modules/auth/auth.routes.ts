import { Router, type RequestHandler } from 'express';
import { authenticate } from '../../middleware/authenticate';
import { authRateLimiter } from '../../middleware/rateLimiter';
import { validateBody } from '../../middleware/validate';
import { ApiError } from '../../utils/ApiError';
import { asyncHandler } from '../../utils/asyncHandler';
import * as controller from './auth.controller';
import {
  forgotPasswordSchema,
  googleSchema,
  loginSchema,
  logoutSchema,
  refreshSchema,
  registerSchema,
  resetPasswordSchema,
} from './auth.validation';

export const authRouter = Router();

const requireJson: RequestHandler = (req, _res, next) => {
  if (!req.is('application/json')) {
    next(new ApiError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Google sign-in requires a JSON request'));
    return;
  }
  next();
};

authRouter.post(
  '/register',
  authRateLimiter,
  validateBody(registerSchema),
  asyncHandler(controller.register),
);
authRouter.post(
  '/login',
  authRateLimiter,
  validateBody(loginSchema),
  asyncHandler(controller.login),
);
authRouter.post(
  '/google',
  authRateLimiter,
  requireJson,
  validateBody(googleSchema),
  asyncHandler(controller.google),
);
authRouter.post(
  '/google/link',
  authRateLimiter,
  requireJson,
  authenticate,
  validateBody(googleSchema),
  asyncHandler(controller.linkGoogle),
);
authRouter.post(
  '/refresh',
  authRateLimiter,
  validateBody(refreshSchema),
  asyncHandler(controller.refresh),
);
authRouter.post('/logout', validateBody(logoutSchema), asyncHandler(controller.logout));
authRouter.get('/me', authenticate, asyncHandler(controller.me));
authRouter.post(
  '/forgot-password',
  authRateLimiter,
  validateBody(forgotPasswordSchema),
  asyncHandler(controller.forgotPassword),
);
authRouter.post(
  '/reset-password',
  authRateLimiter,
  validateBody(resetPasswordSchema),
  asyncHandler(controller.resetPassword),
);
