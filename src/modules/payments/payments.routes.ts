import { Router } from 'express';
import { authenticate } from '../../middleware/authenticate';
import { authorize } from '../../middleware/authorize';
import { validateBody, validateQuery } from '../../middleware/validate';
import { asyncHandler } from '../../utils/asyncHandler';
import * as controller from './payments.controller';
import {
  createCheckoutSessionSchema,
  transactionQuerySchema,
} from './payments.validation';

export const paymentsRouter = Router();

paymentsRouter.post(
  '/create-checkout-session',
  authenticate,
  authorize('User'),
  validateBody(createCheckoutSessionSchema),
  asyncHandler(controller.createCheckoutSession),
);
paymentsRouter.get(
  '/history',
  authenticate,
  validateQuery(transactionQuerySchema),
  asyncHandler(controller.listTransactions),
);
paymentsRouter.get(
  '/transactions',
  authenticate,
  validateQuery(transactionQuerySchema),
  asyncHandler(controller.listTransactions),
);
paymentsRouter.get(
  '/session/:sessionId',
  authenticate,
  asyncHandler(controller.getSessionStatus),
);
paymentsRouter.get('/:id', authenticate, asyncHandler(controller.getTransaction));

export const paymentsWebhookHandler = asyncHandler(controller.webhook);
