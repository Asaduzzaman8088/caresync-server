import type { Request, Response } from 'express';
import { sendCreated, sendSuccess } from '../../utils/ApiResponse';
import type { PrescriptionQuery } from './prescriptions.validation';
import * as service from './prescriptions.service';

export async function create(req: Request, res: Response): Promise<void> {
  const prescription = await service.createPrescription(req.user!, req.body);
  sendCreated(res, { prescription });
}

export async function update(req: Request, res: Response): Promise<void> {
  const prescription = await service.updatePrescription(
    req.user!,
    req.params.id!,
    req.body,
  );
  sendSuccess(res, { prescription });
}

export async function get(req: Request, res: Response): Promise<void> {
  const prescription = await service.getPrescription(req.user!, req.params.id!);
  sendSuccess(res, { prescription });
}

export async function getByAppointment(req: Request, res: Response): Promise<void> {
  const prescription = await service.getPrescriptionByAppointment(
    req.user!,
    req.params.appointmentId!,
  );
  sendSuccess(res, { prescription });
}

export async function list(req: Request, res: Response): Promise<void> {
  const query = req.query as unknown as PrescriptionQuery;
  const result = await service.listPrescriptions(req.user!, query);
  sendSuccess(res, result);
}
