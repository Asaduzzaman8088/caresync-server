import { Router } from 'express';
import { authenticate } from '../../middleware/authenticate';
import { authorize } from '../../middleware/authorize';
import { validateBody, validateQuery } from '../../middleware/validate';
import { asyncHandler } from '../../utils/asyncHandler';
import * as controller from './appointments.controller';
import {
  appointmentQuerySchema,
  cancelAppointmentSchema,
  createAppointmentSchema,
  meetingSchema,
  updateAppointmentStatusSchema,
} from './appointments.validation';

export const appointmentsRouter = Router();

appointmentsRouter.use(authenticate);

appointmentsRouter.post(
  '/',
  authorize('User'),
  validateBody(createAppointmentSchema),
  asyncHandler(controller.create),
);
appointmentsRouter.get(
  '/',
  validateQuery(appointmentQuerySchema),
  asyncHandler(controller.list),
);
appointmentsRouter.get(
  '/my',
  validateQuery(appointmentQuerySchema),
  asyncHandler(controller.list),
);
appointmentsRouter.patch(
  '/:id/cancel',
  validateBody(cancelAppointmentSchema),
  asyncHandler(controller.cancel),
);
appointmentsRouter.patch(
  '/:id/status',
  authorize('Operator', 'Admin'),
  validateBody(updateAppointmentStatusSchema),
  asyncHandler(controller.updateStatus),
);
appointmentsRouter.patch('/:id/meeting', authorize('Operator'), validateBody(meetingSchema), asyncHandler(controller.updateMeeting));
appointmentsRouter.get('/:id', asyncHandler(controller.get));
