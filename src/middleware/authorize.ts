import type { RequestHandler } from 'express';
import type { Role } from '../types/domain';
import { ApiError } from '../utils/ApiError';

export function authorize(...roles: Role[]): RequestHandler {
  return (req, _res, next) => {
    if (!req.user) {
      next(new ApiError(401, 'UNAUTHORIZED', 'Authentication required'));
      return;
    }
    if (roles.length > 0 && !roles.includes(req.user.role)) {
      next(new ApiError(403, 'FORBIDDEN', 'Insufficient permissions'));
      return;
    }
    next();
  };
}
