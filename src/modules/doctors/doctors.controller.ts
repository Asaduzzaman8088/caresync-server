import type { Request, Response } from 'express';
import { ApiError } from '../../utils/ApiError';
import { sendCreated, sendSuccess } from '../../utils/ApiResponse';
import type { DoctorQuery } from './doctors.validation';
import * as service from './doctors.service';

export async function list(req: Request, res: Response): Promise<void> {
  const query = req.query as unknown as DoctorQuery;
  const result = await service.listDoctors(query);
  sendSuccess(res, result);
}

export async function featured(req: Request, res: Response): Promise<void> {
  const rawLimit = Number(req.query.limit);
  const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(Math.trunc(rawLimit), 1), 24) : 6;
  const doctors = await service.featuredDoctors(limit);
  sendSuccess(res, { doctors });
}

export async function get(req: Request, res: Response): Promise<void> {
  const doctor = await service.getDoctor(req.params.id!);
  sendSuccess(res, { doctor });
}

export async function me(req: Request, res: Response): Promise<void> {
  const doctor = await service.getMyDoctor(req.user!.id);
  sendSuccess(res, { doctor });
}

export async function saveMine(req: Request, res: Response): Promise<void> {
  const doctor = await service.saveMyDoctor(req.user!.id, req.body);
  sendCreated(res, { doctor });
}

export async function updateMine(req: Request, res: Response): Promise<void> {
  const doctor = await service.updateMyDoctor(req.user!.id, req.body);
  sendSuccess(res, { doctor });
}

export async function update(req: Request, res: Response): Promise<void> {
  if (req.user!.role === 'Admin') {
    const doctor = await service.updateDoctorByAdmin(req.params.id!, req.body);
    sendSuccess(res, { doctor });
    return;
  }

  const current = await service.getMyDoctor(req.user!.id);
  if (current.id !== req.params.id) {
    throw new ApiError(403, 'FORBIDDEN', 'You can only update your own doctor profile');
  }
  const doctor = await service.updateMyDoctor(req.user!.id, req.body);
  sendSuccess(res, { doctor });
}

export async function pending(_req: Request, res: Response): Promise<void> {
  const doctors = await service.listPendingDoctors();
  sendSuccess(res, { doctors });
}

export async function verify(req: Request, res: Response): Promise<void> {
  const doctor = await service.verifyDoctor(req.params.id!, req.body);
  sendSuccess(res, { doctor });
}

export async function setStatus(req: Request, res: Response): Promise<void> {
  const doctor = await service.setDoctorActive(req.params.id!, req.body.isActive);
  sendSuccess(res, { doctor });
}
