import { Router } from 'express';
import { authenticate, optionalAuthenticate } from '../../middleware/authenticate';
import { authorize } from '../../middleware/authorize';
import { validateBody, validateQuery } from '../../middleware/validate';
import { asyncHandler } from '../../utils/asyncHandler';
import * as controller from './slots.controller';
import { createSlotSchema, slotQuerySchema, updateSlotSchema } from './slots.validation';

export const slotsRouter = Router();

slotsRouter.get(
  '/',
  optionalAuthenticate,
  validateQuery(slotQuerySchema),
  asyncHandler(controller.list),
);
slotsRouter.post(
  '/',
  authenticate,
  authorize('Operator'),
  validateBody(createSlotSchema),
  asyncHandler(controller.create),
);
slotsRouter.patch(
  '/:id',
  authenticate,
  authorize('Operator'),
  validateBody(updateSlotSchema),
  asyncHandler(controller.update),
);
slotsRouter.delete(
  '/:id',
  authenticate,
  authorize('Operator'),
  asyncHandler(controller.remove),
);
