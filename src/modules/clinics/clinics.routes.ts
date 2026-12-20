import { Router } from 'express';
import { authenticate, optionalAuthenticate } from '../../middleware/authenticate';
import { authorize } from '../../middleware/authorize';
import { validateBody } from '../../middleware/validate';
import { asyncHandler } from '../../utils/asyncHandler';
import * as controller from './clinics.controller';
import { createClinicSchema, updateClinicSchema } from './clinics.validation';

export const clinicsRouter = Router();

clinicsRouter.get('/', optionalAuthenticate, asyncHandler(controller.list));
clinicsRouter.get('/:id', optionalAuthenticate, asyncHandler(controller.get));

clinicsRouter.post(
  '/',
  authenticate,
  authorize('Admin'),
  validateBody(createClinicSchema),
  asyncHandler(controller.create),
);
clinicsRouter.patch(
  '/:id',
  authenticate,
  authorize('Admin'),
  validateBody(updateClinicSchema),
  asyncHandler(controller.update),
);
clinicsRouter.delete(
  '/:id',
  authenticate,
  authorize('Admin'),
  asyncHandler(controller.remove),
);
