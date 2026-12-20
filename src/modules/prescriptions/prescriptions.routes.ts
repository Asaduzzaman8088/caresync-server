import { Router } from 'express';
import { authenticate } from '../../middleware/authenticate';
import { authorize } from '../../middleware/authorize';
import { validateBody, validateQuery } from '../../middleware/validate';
import { asyncHandler } from '../../utils/asyncHandler';
import * as controller from './prescriptions.controller';
import {
  createPrescriptionSchema,
  prescriptionQuerySchema,
  updatePrescriptionSchema,
} from './prescriptions.validation';

export const prescriptionsRouter = Router();

prescriptionsRouter.use(authenticate);

prescriptionsRouter.post(
  '/',
  authorize('Operator'),
  validateBody(createPrescriptionSchema),
  asyncHandler(controller.create),
);
prescriptionsRouter.get(
  '/',
  validateQuery(prescriptionQuerySchema),
  asyncHandler(controller.list),
);
prescriptionsRouter.get(
  '/my',
  validateQuery(prescriptionQuerySchema),
  asyncHandler(controller.list),
);
prescriptionsRouter.get(
  '/appointment/:appointmentId',
  asyncHandler(controller.getByAppointment),
);
prescriptionsRouter.get('/:id', asyncHandler(controller.get));
prescriptionsRouter.patch(
  '/:id',
  authorize('Operator', 'Admin'),
  validateBody(updatePrescriptionSchema),
  asyncHandler(controller.update),
);
