import { Router } from 'express';
import { authenticate } from '../../middleware/authenticate';
import { validateBody, validateQuery } from '../../middleware/validate';
import { asyncHandler } from '../../utils/asyncHandler';
import * as controller from './reviews.controller';
import {
  createReviewSchema,
  reviewQuerySchema,
  updateReviewSchema,
} from './reviews.validation';

export const reviewsRouter = Router();

reviewsRouter.get(
  '/',
  validateQuery(reviewQuerySchema),
  asyncHandler(controller.list),
);
reviewsRouter.get(
  '/doctor/:doctorId',
  validateQuery(reviewQuerySchema),
  asyncHandler(controller.listByDoctor),
);
reviewsRouter.get(
  '/appointment/:appointmentId',
  authenticate,
  asyncHandler(controller.getByAppointment),
);
reviewsRouter.post(
  '/',
  authenticate,
  validateBody(createReviewSchema),
  asyncHandler(controller.create),
);
reviewsRouter.patch(
  '/:id',
  authenticate,
  validateBody(updateReviewSchema),
  asyncHandler(controller.update),
);
reviewsRouter.delete('/:id', authenticate, asyncHandler(controller.remove));
