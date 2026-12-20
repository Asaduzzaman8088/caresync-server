import { Router } from 'express';
import { authenticate } from '../../middleware/authenticate';
import { authorize } from '../../middleware/authorize';
import { asyncHandler } from '../../utils/asyncHandler';
import * as controller from './analytics.controller';

export const analyticsRouter = Router();

analyticsRouter.use(authenticate);
analyticsRouter.get('/admin', authorize('Admin'), asyncHandler(controller.admin));
analyticsRouter.get('/operator', authorize('Operator'), asyncHandler(controller.operator));
