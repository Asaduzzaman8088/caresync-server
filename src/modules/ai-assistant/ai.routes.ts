import { Router } from 'express';
import { authenticate } from '../../middleware/authenticate';
import { aiRateLimiter } from '../../middleware/rateLimiter';
import { validateBody } from '../../middleware/validate';
import { asyncHandler } from '../../utils/asyncHandler';
import * as controller from './ai.controller';
import { chatSchema, symptomCheckerSchema } from './ai.validation';

export const aiRouter = Router();

aiRouter.post(
  '/symptom-checker',
  authenticate,
  aiRateLimiter,
  validateBody(symptomCheckerSchema),
  asyncHandler(controller.symptomChecker),
);
aiRouter.post(
  '/chat',
  authenticate,
  aiRateLimiter,
  validateBody(chatSchema),
  asyncHandler(controller.symptomChecker),
);
