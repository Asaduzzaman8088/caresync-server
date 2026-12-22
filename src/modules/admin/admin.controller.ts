import type { Request, Response } from 'express';
import { sendSuccess } from '../../utils/ApiResponse';
import * as doctorsService from '../doctors/doctors.service';
import * as paymentsService from '../payments/payments.service';
import type { TransactionQuery } from '../payments/payments.validation';
import type { AdminDoctorQuery, AdminUserQuery } from './admin.validation';
import * as service from './admin.service';

export async function listUsers(req: Request, res: Response): Promise<void> {
  const query = req.query as unknown as AdminUserQuery;
  const result = await service.listUsers(query);
  sendSuccess(res, result);
}

export async function updateUserStatus(req: Request, res: Response): Promise<void> {
  const user = await service.setUserStatus(
    req.user!,
    req.params.id!,
    req.body.isActive,
  );
  sendSuccess(res, { user });
}

export async function updateUserRole(req: Request, res: Response): Promise<void> {
  const user = await service.setUserRole(req.user!, req.params.id!, req.body.role);
  sendSuccess(res, { user });
}

export async function listDoctors(req: Request, res: Response): Promise<void> {
  const query = req.query as unknown as AdminDoctorQuery;
  const result = await service.listAllDoctors(query);
  sendSuccess(res, result);
}

export async function pendingDoctors(_req: Request, res: Response): Promise<void> {
  const doctors = await doctorsService.listPendingDoctors();
  sendSuccess(res, { doctors });
}

export async function verifyDoctor(req: Request, res: Response): Promise<void> {
  const doctor = await doctorsService.verifyDoctor(req.params.id!, req.body);
  sendSuccess(res, { doctor });
}

export async function listTransactions(req: Request, res: Response): Promise<void> {
  const query = req.query as unknown as TransactionQuery;
  const result = await paymentsService.listTransactions(req.user!, query);
  sendSuccess(res, result);
}
