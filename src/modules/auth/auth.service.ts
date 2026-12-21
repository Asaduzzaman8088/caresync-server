import { randomBytes } from 'node:crypto';
import { OAuth2Client } from 'google-auth-library';
import { ObjectId, type WithId } from 'mongodb';
import { getCollection } from '../../config/db';
import { env } from '../../config/env';
import { COLLECTIONS } from '../../config/indexes';
import type {
  DoctorDoc,
  PasswordResetTokenDoc,
  RefreshTokenDoc,
  Role,
  UserDoc,
} from '../../types/domain';
import { ApiError } from '../../utils/ApiError';
import { normalizeEmail } from '../../utils/helpers';
import { buildRefreshToken, hashToken, signAccessToken, verifyRefreshToken } from '../../utils/jwt';
import { hashPassword, verifyPassword } from '../../utils/password';
import { toPrivateDoctor, type DoctorProfile } from '../doctors/doctor.serializer';
import type { ForgotPasswordInput, LoginInput, RegisterInput } from './auth.validation';

const MIN_PASSWORD_LENGTH_MESSAGE = 'Password must be at least 6 characters';

export interface PublicUser {
  id: string;
  name: string;
  email: string;
  role: Role;
  image: string | null;
  phone: string | null;
  bio: string | null;
  isActive: boolean;
  createdAt: Date;
}

export interface AuthResult {
  user: PublicUser;
  accessToken: string;
  refreshToken: string;
}

export interface SessionResult {
  user: PublicUser;
  doctor: DoctorProfile | null;
}

export function toPublicUser(user: UserDoc): PublicUser {
  return {
    id: user._id!.toHexString(),
    name: user.name,
    email: user.email,
    role: user.role,
    image: user.image,
    phone: user.phone,
    bio: user.bio,
    isActive: user.isActive,
    createdAt: user.createdAt,
  };
}

function users() {
  return getCollection<UserDoc>(COLLECTIONS.users);
}

function doctors() {
  return getCollection<DoctorDoc>(COLLECTIONS.doctors);
}

function refreshTokens() {
  return getCollection<RefreshTokenDoc>(COLLECTIONS.refreshTokens);
}

function resetTokens() {
  return getCollection<PasswordResetTokenDoc>(COLLECTIONS.passwordResetTokens);
}

async function issueTokens(user: UserDoc): Promise<{ accessToken: string; refreshToken: string }> {
  const userId = user._id!.toHexString();
  const accessToken = signAccessToken({ id: userId, role: user.role });
  const refresh = buildRefreshToken(userId);

  await refreshTokens().insertOne({
    userId: user._id!,
    tokenHash: refresh.tokenHash,
    expiresAt: refresh.expiresAt,
    revokedAt: null,
    createdAt: new Date(),
  });

  return { accessToken, refreshToken: refresh.token };
}

async function createOperatorProfile(user: UserDoc): Promise<void> {
  const now = new Date();
  const doctor: DoctorDoc = {
    userId: user._id!,
    fullName: user.name,
    departmentId: null,
    specialization: '',
    qualifications: [],
    experience: 0,
    licenseNumber: null,
    licenseDocument: null,
    bio: null,
    consultationFee: 0,
    clinicIds: [],
    location: null,
    languages: [],
    rating: 0,
    totalReviews: 0,
    verificationStatus: 'Pending',
    rejectionReason: null,
    isVerified: false,
    isActive: true,
    createdAt: now,
    updatedAt: now,
  };
  await doctors().insertOne(doctor);
}

export async function register(input: RegisterInput): Promise<AuthResult> {
  const email = normalizeEmail(input.email);
  const existing = await users().findOne({ email }, { projection: { _id: 1 } });
  if (existing) {
    throw new ApiError(409, 'EMAIL_IN_USE', 'An account with this email already exists');
  }

  const now = new Date();
  const user: UserDoc = {
    name: input.name.trim(),
    email,
    passwordHash: await hashPassword(input.password),
    role: input.role ?? 'User',
    image: input.image?.trim() || null,
    phone: input.phone?.trim() || null,
    bio: null,
    googleId: null,
    isActive: true,
    createdAt: now,
    updatedAt: now,
  };

  let inserted;
  try {
    inserted = await users().insertOne(user);
  } catch (error) {
    if (error instanceof Error && 'code' in error && (error as { code?: number }).code === 11000) {
      throw new ApiError(409, 'EMAIL_IN_USE', 'An account with this email already exists');
    }
    throw error;
  }

  user._id = inserted.insertedId;

  if (user.role === 'Operator') {
    try {
      await createOperatorProfile(user);
    } catch (error) {
      await users().deleteOne({ _id: inserted.insertedId });
      throw error;
    }
  }

  const tokens = await issueTokens(user);
  return { user: toPublicUser(user), ...tokens };
}

export async function login(input: LoginInput): Promise<AuthResult> {
  const email = normalizeEmail(input.email);
  const user = await users().findOne({ email });
  if (!user || !user.passwordHash) {
    throw new ApiError(401, 'INVALID_CREDENTIALS', 'Invalid email or password');
  }

  const valid = await verifyPassword(input.password, user.passwordHash);
  if (!valid) {
    throw new ApiError(401, 'INVALID_CREDENTIALS', 'Invalid email or password');
  }

  if (!user.isActive) {
    throw new ApiError(403, 'ACCOUNT_DISABLED', 'This account has been deactivated');
  }

  const tokens = await issueTokens(user);
  return { user: toPublicUser(user), ...tokens };
}

export async function googleLogin(credential: string): Promise<AuthResult> {
  if (!env.googleClientId) {
    throw ApiError.serviceUnavailable(
      'GOOGLE_NOT_CONFIGURED',
      'Google sign-in is not configured. Add GOOGLE_CLIENT_ID to the server environment.',
    );
  }

  const client = new OAuth2Client(env.googleClientId);
  let payload;
  try {
    const ticket = await client.verifyIdToken({
      idToken: credential,
      audience: env.googleClientId,
    });
    payload = ticket.getPayload();
  } catch {
    throw new ApiError(401, 'INVALID_GOOGLE_TOKEN', 'Google credential is invalid or expired');
  }

  if (!payload?.email || !payload.email_verified || !payload.sub) {
    throw new ApiError(401, 'INVALID_GOOGLE_TOKEN', 'Google account email is not verified');
  }

  const email = normalizeEmail(payload.email);
  const now = new Date();
  let user: WithId<UserDoc> | null = await users().findOne({ googleId: payload.sub });
  if (!user) {
    user = await users().findOne({ email });
  }

  if (user) {
    if (!user.isActive) {
      throw new ApiError(403, 'ACCOUNT_DISABLED', 'This account has been deactivated');
    }
    const update: Partial<UserDoc> = { updatedAt: now };
    if (!user.googleId) update.googleId = payload.sub;
    if (!user.image && payload.picture) update.image = payload.picture;
    await users().updateOne({ _id: user._id }, { $set: update });
    user = { ...user, ...update };
  } else {
    const newUser: UserDoc = {
      name: payload.name?.trim() || email.split('@')[0] || 'CareSync user',
      email,
      passwordHash: null,
      role: 'User',
      image: payload.picture ?? null,
      phone: null,
      bio: null,
      googleId: payload.sub,
      isActive: true,
      createdAt: now,
      updatedAt: now,
    };
    try {
      const inserted = await users().insertOne(newUser);
      user = { ...newUser, _id: inserted.insertedId };
    } catch (error) {
      if (error instanceof Error && 'code' in error && (error as { code?: number }).code === 11000) {
        user = await users().findOne({ email });
        if (!user) throw error;
      } else {
        throw error;
      }
    }
  }

  if (!user) {
    throw new ApiError(401, 'INVALID_GOOGLE_TOKEN', 'Unable to sign in with Google');
  }

  const tokens = await issueTokens(user);
  return { user: toPublicUser(user), ...tokens };
}

export async function refresh(
  token: string,
): Promise<{ accessToken: string; refreshToken: string }> {
  const payload = verifyRefreshToken(token);
  if (!ObjectId.isValid(payload.sub)) {
    throw new ApiError(401, 'INVALID_TOKEN', 'Refresh token is invalid or expired');
  }

  const tokenHash = hashToken(token);
  const stored = await refreshTokens().findOne({ tokenHash });
  if (
    !stored ||
    stored.userId.toHexString() !== payload.sub ||
    stored.revokedAt !== null ||
    stored.expiresAt.getTime() <= Date.now()
  ) {
    throw new ApiError(401, 'INVALID_TOKEN', 'Refresh token is invalid or expired');
  }

  const user = await users().findOne({ _id: stored.userId });
  if (!user || !user.isActive) {
    throw new ApiError(401, 'INVALID_TOKEN', 'User no longer exists or is inactive');
  }

  const revoked = await refreshTokens().findOneAndUpdate(
    { _id: stored._id, revokedAt: null },
    { $set: { revokedAt: new Date() } },
  );
  if (!revoked) {
    throw new ApiError(401, 'INVALID_TOKEN', 'Refresh token has already been used');
  }

  const material = buildRefreshToken(payload.sub);
  await refreshTokens().insertOne({
    userId: stored.userId,
    tokenHash: material.tokenHash,
    expiresAt: material.expiresAt,
    revokedAt: null,
    createdAt: new Date(),
  });

  return {
    accessToken: signAccessToken({ id: payload.sub, role: user.role }),
    refreshToken: material.token,
  };
}

export async function logout(token: string | undefined): Promise<void> {
  if (!token) return;
  await refreshTokens().updateMany(
    { tokenHash: hashToken(token), revokedAt: null },
    { $set: { revokedAt: new Date() } },
  );
}

export async function me(userId: string): Promise<SessionResult> {
  if (!ObjectId.isValid(userId)) {
    throw new ApiError(401, 'UNAUTHORIZED', 'Authentication required');
  }
  const user = await users().findOne({ _id: new ObjectId(userId) });
  if (!user) {
    throw new ApiError(401, 'UNAUTHORIZED', 'User no longer exists');
  }

  const doctor = user.role === 'Operator' ? await doctors().findOne({ userId: user._id }) : null;
  return {
    user: toPublicUser(user),
    doctor: doctor ? toPrivateDoctor(doctor) : null,
  };
}

export async function forgotPassword(
  input: ForgotPasswordInput,
): Promise<{ resetToken: string | null }> {
  const { resendApiKey, emailFrom } = env;
  if (env.isProduction && (!resendApiKey || !emailFrom)) {
    throw ApiError.serviceUnavailable('PASSWORD_RESET_UNAVAILABLE', 'Password reset is temporarily unavailable');
  }

  const email = normalizeEmail(input.email);
  const user = await users().findOne({ email });

  if (!user) {
    return { resetToken: null };
  }

  const token = randomBytes(32).toString('hex');
  const now = new Date();
  const { insertedId } = await resetTokens().insertOne({
    userId: user._id!,
    tokenHash: hashToken(token),
    expiresAt: new Date(now.getTime() + 60 * 60 * 1000),
    usedAt: null,
    createdAt: now,
  });

  if (resendApiKey && emailFrom) {
    const link = new URL('/reset-password', env.clientUrl);
    link.searchParams.set('token', token);
    try {
      const response = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: `Bearer ${resendApiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          from: emailFrom,
          to: [user.email],
          subject: 'Reset your CareSync password',
          text: `Use this link within one hour to reset your CareSync password:\n${link}\n\nIf you did not request a reset, you can ignore this email.`,
        }),
        signal: AbortSignal.timeout(8_000),
      });
      if (!response.ok) {
        await resetTokens().deleteOne({ _id: insertedId });
        console.error('Password reset email rejected by Resend:', response.status);
      }
    } catch {
      console.error('Password reset email delivery could not be confirmed');
    }
    return { resetToken: null };
  }

  return { resetToken: token };
}

export async function resetPassword(token: string, password: string): Promise<void> {
  const stored = await resetTokens().findOne({ tokenHash: hashToken(token) });
  if (!stored || stored.usedAt !== null || stored.expiresAt.getTime() <= Date.now()) {
    throw new ApiError(400, 'INVALID_RESET_TOKEN', 'Reset token is invalid or expired');
  }

  if (password.length < 8) {
    throw new ApiError(400, 'VALIDATION_ERROR', MIN_PASSWORD_LENGTH_MESSAGE);
  }

  const passwordHash = await hashPassword(password);
  await users().updateOne(
    { _id: stored.userId },
    { $set: { passwordHash, updatedAt: new Date() } },
  );
  await resetTokens().updateOne({ _id: stored._id }, { $set: { usedAt: new Date() } });
  await refreshTokens().updateMany(
    { userId: stored.userId, revokedAt: null },
    { $set: { revokedAt: new Date() } },
  );
}
