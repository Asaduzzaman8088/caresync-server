import type { Request, Response } from 'express';
import { sendSuccess } from '../../utils/ApiResponse';
import * as service from './analytics.service';

export async function admin(_req: Request, res: Response): Promise<void> {
  const analytics = await service.getAdminAnalytics();
  sendSuccess(res, { analytics });
}

export async function operator(req: Request, res: Response): Promise<void> {
  const analytics = await service.getOperatorAnalytics(req.user!);
  sendSuccess(res, { analytics });
}
