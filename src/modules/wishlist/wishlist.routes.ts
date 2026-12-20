import { Router } from 'express';
import { authenticate } from '../../middleware/authenticate';
import { authorize } from '../../middleware/authorize';
import { validateParams } from '../../middleware/validate';
import { asyncHandler } from '../../utils/asyncHandler';
import * as controller from './wishlist.controller';
import { wishlistDoctorParamsSchema } from './wishlist.validation';

export const wishlistRouter = Router();

wishlistRouter.use(authenticate, authorize('User'));

wishlistRouter.get('/', asyncHandler(controller.get));
wishlistRouter.post(
  '/:doctorId',
  validateParams(wishlistDoctorParamsSchema),
  asyncHandler(controller.add),
);
wishlistRouter.delete(
  '/:doctorId',
  validateParams(wishlistDoctorParamsSchema),
  asyncHandler(controller.remove),
);
