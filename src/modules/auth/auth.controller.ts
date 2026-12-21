import type { CookieOptions, Request, Response } from 'express';
import { env } from '../../config/env';
import { sendCreated, sendSuccess } from '../../utils/ApiResponse';
import * as authService from './auth.service';

function cookieOptions(): CookieOptions {
  return {
    httpOnly: true,
    secure: env.isProduction,
    sameSite: env.isProduction ? 'none' : 'lax',
    path: '/api/auth',
    ...(env.cookieDomain ? { domain: env.cookieDomain } : {}),
  };
}

function setRefreshCookie(res: Response, token: string): void {
  res.cookie('refreshToken', token, {
    ...cookieOptions(),
    maxAge: env.refreshTokenTtlSeconds * 1000,
  });
}

function clearRefreshCookie(res: Response): void {
  res.clearCookie('refreshToken', cookieOptions());
}

function refreshTokenFrom(req: Request): string | undefined {
  const fromCookie = typeof req.cookies?.refreshToken === 'string' ? req.cookies.refreshToken : '';
  const fromBody = typeof req.body?.refreshToken === 'string' ? req.body.refreshToken : '';
  return fromCookie || fromBody || undefined;
}

export async function register(req: Request, res: Response): Promise<void> {
  const result = await authService.register(req.body);
  setRefreshCookie(res, result.refreshToken);
  sendCreated(res, { user: result.user, accessToken: result.accessToken });
}

export async function login(req: Request, res: Response): Promise<void> {
  const result = await authService.login(req.body);
  setRefreshCookie(res, result.refreshToken);
  sendSuccess(res, { user: result.user, accessToken: result.accessToken });
}

export async function google(req: Request, res: Response): Promise<void> {
  const result = await authService.googleLogin(req.body.credential);
  setRefreshCookie(res, result.refreshToken);
  sendSuccess(res, { user: result.user, accessToken: result.accessToken });
}

export async function linkGoogle(req: Request, res: Response): Promise<void> {
  const user = await authService.linkGoogleAccount(req.user!.id, req.body.credential);
  sendSuccess(res, { user });
}

export async function refresh(req: Request, res: Response): Promise<void> {
  const token = refreshTokenFrom(req);
  if (!token) {
    res.status(401).json({
      success: false,
      error: { code: 'UNAUTHORIZED', message: 'Refresh token is required' },
    });
    return;
  }

  const result = await authService.refresh(token);
  setRefreshCookie(res, result.refreshToken);
  sendSuccess(res, { accessToken: result.accessToken });
}

export async function logout(req: Request, res: Response): Promise<void> {
  await authService.logout(refreshTokenFrom(req));
  clearRefreshCookie(res);
  res.status(204).send();
}

export async function me(req: Request, res: Response): Promise<void> {
  const result = await authService.me(req.user!.id);
  sendSuccess(res, result);
}

export async function forgotPassword(req: Request, res: Response): Promise<void> {
  const result = await authService.forgotPassword(req.body);
  sendSuccess(res, {
    message: 'If an account exists for that email, you will receive a password reset link.',
    ...(result.resetToken ? { resetToken: result.resetToken } : {}),
  });
}

export async function resetPassword(req: Request, res: Response): Promise<void> {
  await authService.resetPassword(req.body.token, req.body.password);
  sendSuccess(res, { message: 'Password has been reset. You can sign in now.' });
}
