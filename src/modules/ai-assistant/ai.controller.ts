import type { Request, Response } from 'express';
import { sendSuccess } from '../../utils/ApiResponse';
import * as service from './ai.service';

export async function symptomChecker(req: Request, res: Response): Promise<void> {
  const result = await service.analyzeSymptoms(req.body);
  sendSuccess(res, { result });
}
