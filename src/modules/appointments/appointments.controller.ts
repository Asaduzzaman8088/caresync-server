import type { Request, Response } from 'express';
import { sendCreated, sendSuccess } from '../../utils/ApiResponse';
import type { AppointmentQuery } from './appointments.validation';
import * as service from './appointments.service';

export async function create(req: Request, res: Response): Promise<void> {
  const result = await service.createAppointment(req.user!, req.body);
  sendCreated(res, result);
}

export async function list(req: Request, res: Response): Promise<void> {
  const query = req.query as unknown as AppointmentQuery;
  const result = await service.listAppointments(req.user!, query);
  sendSuccess(res, result);
}

export async function get(req: Request, res: Response): Promise<void> {
  const appointment = await service.getAppointment(req.user!, req.params.id!);
  sendSuccess(res, { appointment });
}

export async function cancel(req: Request, res: Response): Promise<void> {
  const appointment = await service.cancelAppointment(
    req.user!,
    req.params.id!,
    req.body.reason,
  );
  sendSuccess(res, { appointment });
}

export async function updateStatus(req: Request, res: Response): Promise<void> {
  const appointment = await service.updateAppointmentStatus(
    req.user!,
    req.params.id!,
    req.body,
  );
  sendSuccess(res, { appointment });
}

export async function updateMeeting(req: Request, res: Response): Promise<void> {
  const appointment = await service.updateMeeting(req.user!, req.params.id!, req.body.meetingUrl);
  sendSuccess(res, { appointment });
}
