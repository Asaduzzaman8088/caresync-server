import { Router } from 'express';
import { authenticate, optionalAuthenticate } from '../../middleware/authenticate';
import { authorize } from '../../middleware/authorize';
import { validateBody } from '../../middleware/validate';
import { asyncHandler } from '../../utils/asyncHandler';
import * as controller from './departments.controller';
import { createDepartmentSchema, updateDepartmentSchema } from './departments.validation';

export const departmentsRouter = Router();

departmentsRouter.get('/', optionalAuthenticate, asyncHandler(controller.list));
departmentsRouter.get('/:id', optionalAuthenticate, asyncHandler(controller.get));

departmentsRouter.post(
  '/',
  authenticate,
  authorize('Admin'),
  validateBody(createDepartmentSchema),
  asyncHandler(controller.create),
);
departmentsRouter.patch(
  '/:id',
  authenticate,
  authorize('Admin'),
  validateBody(updateDepartmentSchema),
  asyncHandler(controller.update),
);
departmentsRouter.delete(
  '/:id',
  authenticate,
  authorize('Admin'),
  asyncHandler(controller.remove),
);
