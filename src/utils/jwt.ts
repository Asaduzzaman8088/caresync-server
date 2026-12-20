import { createHash, randomUUID } from 'node:crypto';
import jwt, { type JwtPayload, type SignOptions } from 'jsonwebtoken';
import { env } from '../config/env';
import type { Role } from '../types/domain';
import { ApiError } from './ApiError';

const ISSUER = 'caresync';

export interface AccessTokenPayload {
  sub: string;
  role: Role;
  type: 'access';
}

export interface RefreshTokenPayload {
  sub: string;
  jti: string;
  type: 'refresh';
}

export interface RefreshTokenMaterial {
  token: string;
  tokenHash: string;
  expiresAt: Date;
}

function isPayload(decoded: string | JwtPayload): decoded is JwtPayload {
  return typeof decoded !== 'string';
}

export function signAccessToken(user: { id: string; role: Role }): string {
  return jwt.sign({ role: user.role, type: 'access' }, env.jwtSecret, {
    subject: user.id,
    expiresIn: env.accessTokenTtl as SignOptions['expiresIn'],
    issuer: ISSUER,
  });
}

export function verifyAccessToken(token: string): AccessTokenPayload {
  let decoded: string | JwtPayload;
  try {
    decoded = jwt.verify(token, env.jwtSecret, { issuer: ISSUER });
  } catch {
    throw new ApiError(401, 'INVALID_TOKEN', 'Access token is invalid or expired');
  }

  if (
    !isPayload(decoded) ||
    decoded.type !== 'access' ||
    typeof decoded.sub !== 'string' ||
    typeof decoded.role !== 'string'
  ) {
    throw new ApiError(401, 'INVALID_TOKEN', 'Access token is invalid or expired');
  }

  return { sub: decoded.sub, role: decoded.role as Role, type: 'access' };
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function buildRefreshToken(userId: string): RefreshTokenMaterial {
  const jti = randomUUID();
  const token = jwt.sign({ type: 'refresh', jti }, env.refreshSecret, {
    subject: userId,
    expiresIn: env.refreshTokenTtl as SignOptions['expiresIn'],
    issuer: ISSUER,
  });

  return {
    token,
    tokenHash: hashToken(token),
    expiresAt: new Date(Date.now() + env.refreshTokenTtlSeconds * 1000),
  };
}

export function verifyRefreshToken(token: string): RefreshTokenPayload {
  let decoded: string | JwtPayload;
  try {
    decoded = jwt.verify(token, env.refreshSecret, { issuer: ISSUER });
  } catch {
    throw new ApiError(401, 'INVALID_TOKEN', 'Refresh token is invalid or expired');
  }

  if (
    !isPayload(decoded) ||
    decoded.type !== 'refresh' ||
    typeof decoded.sub !== 'string' ||
    typeof decoded.jti !== 'string'
  ) {
    throw new ApiError(401, 'INVALID_TOKEN', 'Refresh token is invalid or expired');
  }

  return { sub: decoded.sub, jti: decoded.jti, type: 'refresh' };
}
