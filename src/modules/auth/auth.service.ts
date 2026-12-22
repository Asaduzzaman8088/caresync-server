import { randomBytes } from 'node:crypto';
import { OAuth2Client } from 'google-auth-library';
import { MongoServerError, ObjectId, type WithId } from 'mongodb';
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
const googleClient = new OAuth2Client();

export interface PublicUser {
  id: string;
  name: string;
  email: string;
  role: Role;
  image: string | null;
  phone: string | null;
  bio: string | null;
  isActive: boolean;
  googleConnected: boolean;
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
    googleConnected: Boolean(user.googleId),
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

export async function createOperatorProfile(user: UserDoc): Promise<void> {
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
  await doctors().updateOne({ userId: user._id! }, { $setOnInsert: doctor }, { upsert: true });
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

async function verifyGoogleCredential(credential: string) {
  if (!env.googleClientId) {
    throw ApiError.serviceUnavailable(
      'GOOGLE_NOT_CONFIGURED',
      'Google sign-in is temporarily unavailable',
    );
  }

  let payload;
  try {
    const ticket = await googleClient.verifyIdToken({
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

  return { sub: payload.sub, email: normalizeEmail(payload.email), name: payload.name, picture: payload.picture };
}

export async function googleLogin(credential: string): Promise<AuthResult> {
  const { sub, email, name, picture } = await verifyGoogleCredential(credential);
  const now = new Date();
  const newUser: UserDoc = {
    name: (name?.trim() || email.split('@')[0] || 'CareSync user').slice(0, 100),
    email,
    passwordHash: null,
    role: 'User',
    image: picture ?? null,
    phone: null,
    bio: null,
    googleId: sub,
    isActive: true,
    createdAt: now,
    updatedAt: now,
  };
  let user: WithId<UserDoc> | null;
  try {
    user = await users().findOneAndUpdate(
      { googleId: sub },
      { $setOnInsert: newUser },
      { upsert: true, returnDocument: 'after' },
    );
  } catch (error) {
    if (!(error instanceof MongoServerError) || error.code !== 11000) throw error;
    user = await users().findOne({ googleId: sub });
  }

  if (!user) {
    throw ApiError.conflict('GOOGLE_LINK_REQUIRED', 'Sign in with your CareSync password, then connect Google in Profile settings.');
  }

  if (!user.isActive) {
    throw new ApiError(403, 'ACCOUNT_DISABLED', 'This account has been deactivated');
  }

  const tokens = await issueTokens(user);
  return { user: toPublicUser(user), ...tokens };
}

export async function linkGoogleAccount(userId: string, credential: string): Promise<PublicUser> {
  const { sub, email } = await verifyGoogleCredential(credential);
  const _id = new ObjectId(userId);
  const user = await users().findOne({ _id, isActive: true });
  if (!user) throw ApiError.unauthorized();
  if (user.email !== email) {
    throw ApiError.badRequest('Choose a Google account with the same email address as your CareSync account.');
  }

  const alreadyLinked = ApiError.conflict('GOOGLE_ALREADY_LINKED', 'A different account is already connected to this Google sign-in.');
  const now = new Date();
  try {
    const linked = await users().findOneAndUpdate(
      { _id, email, isActive: true, googleId: { $in: [null, sub] } },
      { $set: { googleId: sub, updatedAt: now } },
      { returnDocument: 'after' },
    );
    if (!linked) throw alreadyLinked;
    return toPublicUser(linked);
  } catch (error) {
    if (error instanceof MongoServerError && error.code === 11000) throw alreadyLinked;
    throw error;
  }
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
