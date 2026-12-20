import type { Request, Response } from 'express';
import { sendSuccess } from '../../utils/ApiResponse';
import * as service from './wishlist.service';

export async function get(req: Request, res: Response): Promise<void> {
  const result = await service.getWishlist(req.user!);
  sendSuccess(res, result);
}

export async function add(req: Request, res: Response): Promise<void> {
  const result = await service.addToWishlist(req.user!, req.params.doctorId!);
  sendSuccess(res, result);
}

export async function remove(req: Request, res: Response): Promise<void> {
  const result = await service.removeFromWishlist(req.user!, req.params.doctorId!);
  sendSuccess(res, result);
}
