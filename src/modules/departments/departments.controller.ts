import type { Request, Response } from 'express';
import { sendCreated, sendSuccess } from '../../utils/ApiResponse';
import * as service from './departments.service';

export async function list(req: Request, res: Response): Promise<void> {
  const includeInactive = req.user?.role === 'Admin' && req.query.includeInactive === 'true';
  const departments = await service.listDepartments(includeInactive);
  sendSuccess(res, { departments });
}

export async function get(req: Request, res: Response): Promise<void> {
  const includeInactive = req.user?.role === 'Admin';
  const department = await service.findDepartment(req.params.id!, includeInactive);
  sendSuccess(res, { department: service.toDepartmentView(department) });
}

export async function create(req: Request, res: Response): Promise<void> {
  const department = await service.createDepartment(req.body);
  sendCreated(res, { department });
}

export async function update(req: Request, res: Response): Promise<void> {
  const department = await service.updateDepartment(req.params.id!, req.body);
  sendSuccess(res, { department });
}

export async function remove(req: Request, res: Response): Promise<void> {
  const department = await service.deactivateDepartment(req.params.id!);
  sendSuccess(res, { department });
}
