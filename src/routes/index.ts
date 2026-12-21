import { timingSafeEqual } from 'node:crypto';
import { Router } from 'express';
import { env } from '../config/env';
import { adminRouter } from '../modules/admin/admin.routes';
import { aiRouter } from '../modules/ai-assistant/ai.routes';
import { analyticsRouter } from '../modules/analytics/analytics.routes';
import { appointmentsRouter } from '../modules/appointments/appointments.routes';
import { sweepExpiredReservations } from '../modules/appointments/appointments.service';
import { authRouter } from '../modules/auth/auth.routes';
import { clinicsRouter } from '../modules/clinics/clinics.routes';
import { departmentsRouter } from '../modules/departments/departments.routes';
import { doctorsRouter } from '../modules/doctors/doctors.routes';
import { paymentsRouter } from '../modules/payments/payments.routes';
import { prescriptionsRouter } from '../modules/prescriptions/prescriptions.routes';
import { reviewsRouter } from '../modules/reviews/reviews.routes';
import { slotsRouter } from '../modules/slots/slots.routes';
import { supportRouter } from '../modules/support/support.routes';
import { usersRouter } from '../modules/users/users.routes';
import { wishlistRouter } from '../modules/wishlist/wishlist.routes';
import { ApiError } from '../utils/ApiError';
import { sendSuccess } from '../utils/ApiResponse';
import { asyncHandler } from '../utils/asyncHandler';

export const apiRouter = Router();

apiRouter.get('/health', (_req, res) => {
  res.json({
    success: true,
    data: {
      status: 'ok',
      uptime: process.uptime(),
      timestamp: new Date().toISOString(),
    },
  });
});

apiRouter.get('/cron/reservations', asyncHandler(async (req, res) => {
  if (!env.cronSecret) throw ApiError.serviceUnavailable('CRON_UNAVAILABLE', 'Reservation cleanup is unavailable');
  const expected = Buffer.from(`Bearer ${env.cronSecret}`);
  const received = Buffer.from(req.get('Authorization') ?? '');
  if (received.length !== expected.length || !timingSafeEqual(received, expected)) {
    throw ApiError.unauthorized();
  }
  res.set('Cache-Control', 'no-store');
  sendSuccess(res, { processed: await sweepExpiredReservations() });
}));

apiRouter.use('/auth', authRouter);
apiRouter.use('/support', supportRouter);
apiRouter.use('/users', usersRouter);
apiRouter.use('/departments', departmentsRouter);
apiRouter.use('/clinics', clinicsRouter);
apiRouter.use('/doctors', doctorsRouter);
apiRouter.use('/slots', slotsRouter);
apiRouter.use('/appointments', appointmentsRouter);
apiRouter.use('/payments', paymentsRouter);
apiRouter.use('/prescriptions', prescriptionsRouter);
apiRouter.use('/reviews', reviewsRouter);
apiRouter.use('/wishlist', wishlistRouter);
apiRouter.use('/analytics', analyticsRouter);
apiRouter.use('/admin', adminRouter);
apiRouter.use('/ai', aiRouter);
apiRouter.use('/ai-assistant', aiRouter);
