import type { Request, Response } from 'express';
import { sendCreated, sendNoContent, sendSuccess } from '../../utils/ApiResponse';
import type { ReviewQuery } from './reviews.validation';
import * as service from './reviews.service';

export async function create(req: Request, res: Response): Promise<void> {
  const result = await service.createReview(req.user!, req.body);
  sendCreated(res, result);
}

export async function update(req: Request, res: Response): Promise<void> {
  const review = await service.updateReview(req.user!, req.params.id!, req.body);
  sendSuccess(res, { review });
}

export async function remove(req: Request, res: Response): Promise<void> {
  await service.deleteReview(req.user!, req.params.id!);
  sendNoContent(res);
}

export async function getByAppointment(req: Request, res: Response): Promise<void> {
  const review = await service.getReviewByAppointment(
    req.user!,
    req.params.appointmentId!,
  );
  sendSuccess(res, { review });
}

export async function list(req: Request, res: Response): Promise<void> {
  const query = req.query as unknown as ReviewQuery;
  const result = await service.listReviews(query);
  sendSuccess(res, result);
}

export async function listByDoctor(req: Request, res: Response): Promise<void> {
  const query = req.query as unknown as ReviewQuery;
  const result = await service.listReviews({
    ...query,
    doctorId: req.params.doctorId!,
  });
  sendSuccess(res, result);
}
