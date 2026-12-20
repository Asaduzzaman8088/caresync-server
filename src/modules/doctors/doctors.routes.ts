import { Router } from 'express';
import { authenticate } from '../../middleware/authenticate';
import { authorize } from '../../middleware/authorize';
import { validateBody, validateQuery } from '../../middleware/validate';
import { asyncHandler } from '../../utils/asyncHandler';
import * as controller from './doctors.controller';
import {
  doctorProfileSchema,
  doctorQuerySchema,
  doctorStatusSchema,
  updateDoctorProfileSchema,
  verifyDoctorSchema,
} from './doctors.validation';

export const doctorsRouter = Router();

doctorsRouter.get(
  '/',
  validateQuery(doctorQuerySchema),
  asyncHandler(controller.list),
);
doctorsRouter.get('/featured', asyncHandler(controller.featured));

doctorsRouter.get(
  '/me',
  authenticate,
  authorize('Operator'),
  asyncHandler(controller.me),
);
doctorsRouter.patch(
  '/me',
  authenticate,
  authorize('Operator'),
  validateBody(updateDoctorProfileSchema),
  asyncHandler(controller.updateMine),
);
doctorsRouter.post(
  '/',
  authenticate,
  authorize('Operator'),
  validateBody(doctorProfileSchema),
  asyncHandler(controller.saveMine),
);

doctorsRouter.get(
  '/pending',
  authenticate,
  authorize('Admin'),
  asyncHandler(controller.pending),
);
doctorsRouter.patch(
  '/:id/verify',
  authenticate,
  authorize('Admin'),
  validateBody(verifyDoctorSchema),
  asyncHandler(controller.verify),
);
doctorsRouter.patch(
  '/:id/status',
  authenticate,
  authorize('Admin'),
  validateBody(doctorStatusSchema),
  asyncHandler(controller.setStatus),
);

doctorsRouter.get('/:id', asyncHandler(controller.get));
doctorsRouter.patch(
  '/:id',
  authenticate,
  authorize('Operator', 'Admin'),
  validateBody(updateDoctorProfileSchema),
  asyncHandler(controller.update),
);
