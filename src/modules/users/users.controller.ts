import type { Request, Response } from 'express';
import { sendSuccess } from '../../utils/ApiResponse';
import * as service from './users.service';

export async function getProfile(req: Request, res: Response): Promise<void> {
  const user = await service.getProfile(req.user!.id);
  sendSuccess(res, { user });
}

export async function updateProfile(req: Request, res: Response): Promise<void> {
  const user = await service.updateProfile(req.user!.id, req.body);
  sendSuccess(res, { user });
}

export async function changePassword(req: Request, res: Response): Promise<void> {
  await service.changePassword(req.user!.id, req.body);
  sendSuccess(res, { message: 'Password updated. Please sign in again.' });
}

export async function uploadAvatar(req: Request, res: Response): Promise<void> {
  const user = await service.uploadAvatar(req.user!.id, req.file);
  sendSuccess(res, { user });
}
