import { Router } from 'express';
import { authenticate } from '../../middleware/authenticate';
import { authorize } from '../../middleware/authorize';
import { validateBody, validateQuery } from '../../middleware/validate';
import { asyncHandler } from '../../utils/asyncHandler';
import { verifyDoctorSchema } from '../doctors/doctors.validation';
import { transactionQuerySchema } from '../payments/payments.validation';
import { supportInboxRouter } from '../support/support.routes';
import * as controller from './admin.controller';
import {
  adminDoctorQuerySchema,
  adminUserQuerySchema,
  updateUserRoleSchema,
  updateUserStatusSchema,
} from './admin.validation';

export const adminRouter = Router();

adminRouter.use(authenticate, authorize('Admin'));
adminRouter.use('/support-tickets', supportInboxRouter);

adminRouter.get(
  '/users',
  validateQuery(adminUserQuerySchema),
  asyncHandler(controller.listUsers),
);
adminRouter.patch(
  '/users/:id/status',
  validateBody(updateUserStatusSchema),
  asyncHandler(controller.updateUserStatus),
);
adminRouter.patch('/users/:id/role', validateBody(updateUserRoleSchema), asyncHandler(controller.updateUserRole));

adminRouter.get(
  '/doctors',
  validateQuery(adminDoctorQuerySchema),
  asyncHandler(controller.listDoctors),
);
adminRouter.get('/doctors/pending', asyncHandler(controller.pendingDoctors));
adminRouter.patch(
  '/doctors/:id/verify',
  validateBody(verifyDoctorSchema),
  asyncHandler(controller.verifyDoctor),
);

adminRouter.get(
  '/transactions',
  validateQuery(transactionQuerySchema),
  asyncHandler(controller.listTransactions),
);
