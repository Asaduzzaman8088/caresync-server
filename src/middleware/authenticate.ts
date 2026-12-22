import type { RequestHandler } from 'express';
import { ObjectId } from 'mongodb';
import { getCollection } from '../config/db';
import { COLLECTIONS } from '../config/indexes';
import type { UserDoc } from '../types/domain';
import { ApiError } from '../utils/ApiError';
import { verifyAccessToken } from '../utils/jwt';

export const authenticate: RequestHandler = async (req, _res, next) => {
  try {
    const header = req.headers.authorization;
    const bearer = header?.startsWith('Bearer ') ? header.slice('Bearer '.length).trim() : '';
    const cookieToken = typeof req.cookies?.accessToken === 'string' ? req.cookies.accessToken : '';
    const token = bearer || cookieToken;

    if (!token) {
      throw new ApiError(401, 'UNAUTHORIZED', 'Authentication required');
    }

    const payload = verifyAccessToken(token);
    if (!ObjectId.isValid(payload.sub)) {
      throw new ApiError(401, 'UNAUTHORIZED', 'Authentication required');
    }

    const user = await getCollection<UserDoc>(COLLECTIONS.users).findOne({
      _id: new ObjectId(payload.sub),
    });

    if (!user || !user.isActive) {
      throw new ApiError(401, 'UNAUTHORIZED', 'User no longer exists or is inactive');
    }
    if (payload.role !== user.role) {
      throw new ApiError(401, 'UNAUTHORIZED', 'Your account role changed. Sign in again.');
    }

    req.user = {
      id: user._id!.toHexString(),
      name: user.name,
      email: user.email,
      role: user.role,
    };
    next();
  } catch (error) {
    next(error);
  }
};

export const optionalAuthenticate: RequestHandler = async (req, res, next) => {
  const header = req.headers.authorization;
  if (!header?.startsWith('Bearer ')) {
    next();
    return;
  }
  authenticate(req, res, (error) => {
    if (error) {
      next();
      return;
    }
    next();
  });
};
