import type { Request, Response } from 'express';
import { sendCreated, sendSuccess } from '../../utils/ApiResponse';
import type { TransactionQuery } from './payments.validation';
import * as service from './payments.service';

export async function createCheckoutSession(req: Request, res: Response): Promise<void> {
  const result = await service.createCheckoutSession(req.user!, req.body.appointmentId);
  sendCreated(res, result);
}

export async function listTransactions(req: Request, res: Response): Promise<void> {
  const query = req.query as unknown as TransactionQuery;
  const result = await service.listTransactions(req.user!, query);
  sendSuccess(res, result);
}

export async function getSessionStatus(req: Request, res: Response): Promise<void> {
  const result = await service.getCheckoutSessionStatus(
    req.user!,
    req.params.sessionId!,
  );
  sendSuccess(res, result);
}

export async function getTransaction(req: Request, res: Response): Promise<void> {
  const transaction = await service.getTransaction(req.user!, req.params.id!);
  sendSuccess(res, { transaction });
}

export async function webhook(req: Request, res: Response): Promise<void> {
  const rawHeader = req.headers['stripe-signature'];
  const signature = Array.isArray(rawHeader) ? rawHeader[0] : rawHeader;
  const rawBody = Buffer.isBuffer(req.body)
    ? req.body
    : Buffer.from(typeof req.body === 'string' ? req.body : '');

  const result = await service.handleStripeWebhook(rawBody, signature);
  res.status(200).json(result);
}
