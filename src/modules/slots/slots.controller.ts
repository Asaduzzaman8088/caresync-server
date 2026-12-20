import type { Request, Response } from 'express';
import { sendCreated, sendNoContent, sendSuccess } from '../../utils/ApiResponse';
import type { SlotQuery } from './slots.validation';
import * as service from './slots.service';

export async function list(req: Request, res: Response): Promise<void> {
  const query = req.query as unknown as SlotQuery;
  const result = await service.listSlots(query, req.user);
  sendSuccess(res, result);
}

export async function create(req: Request, res: Response): Promise<void> {
  const slot = await service.createSlot(req.user!, req.body);
  sendCreated(res, { slot });
}

export async function update(req: Request, res: Response): Promise<void> {
  const slot = await service.updateSlot(req.user!, req.params.id!, req.body);
  sendSuccess(res, { slot });
}

export async function remove(req: Request, res: Response): Promise<void> {
  await service.deleteSlot(req.user!, req.params.id!);
  sendNoContent(res);
}
