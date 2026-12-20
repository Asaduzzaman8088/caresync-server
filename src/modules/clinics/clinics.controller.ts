import type { Request, Response } from 'express';
import { sendCreated, sendSuccess } from '../../utils/ApiResponse';
import * as service from './clinics.service';

export async function list(req: Request, res: Response): Promise<void> {
  const includeInactive = req.user?.role === 'Admin' && req.query.includeInactive === 'true';
  const clinics = await service.listClinics(includeInactive);
  sendSuccess(res, { clinics });
}

export async function get(req: Request, res: Response): Promise<void> {
  const clinic = await service.findClinic(req.params.id!, req.user?.role === 'Admin');
  sendSuccess(res, { clinic: service.toClinicView(clinic) });
}

export async function create(req: Request, res: Response): Promise<void> {
  const clinic = await service.createClinic(req.body);
  sendCreated(res, { clinic });
}

export async function update(req: Request, res: Response): Promise<void> {
  const clinic = await service.updateClinic(req.params.id!, req.body);
  sendSuccess(res, { clinic });
}

export async function remove(req: Request, res: Response): Promise<void> {
  const clinic = await service.deactivateClinic(req.params.id!);
  sendSuccess(res, { clinic });
}
