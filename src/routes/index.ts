import { Router } from 'express';
import { adminRouter } from '../modules/admin/admin.routes';
import { aiRouter } from '../modules/ai-assistant/ai.routes';
import { analyticsRouter } from '../modules/analytics/analytics.routes';
import { appointmentsRouter } from '../modules/appointments/appointments.routes';
import { authRouter } from '../modules/auth/auth.routes';
import { clinicsRouter } from '../modules/clinics/clinics.routes';
import { departmentsRouter } from '../modules/departments/departments.routes';
import { doctorsRouter } from '../modules/doctors/doctors.routes';
import { paymentsRouter } from '../modules/payments/payments.routes';
import { prescriptionsRouter } from '../modules/prescriptions/prescriptions.routes';
import { reviewsRouter } from '../modules/reviews/reviews.routes';
import { slotsRouter } from '../modules/slots/slots.routes';
import { usersRouter } from '../modules/users/users.routes';
import { wishlistRouter } from '../modules/wishlist/wishlist.routes';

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

apiRouter.use('/auth', authRouter);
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
