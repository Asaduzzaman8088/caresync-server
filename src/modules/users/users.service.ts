import { ObjectId } from 'mongodb';
import { getCollection } from '../../config/db';
import { env } from '../../config/env';
import { COLLECTIONS } from '../../config/indexes';
import type { RefreshTokenDoc, UserDoc } from '../../types/domain';
import { ApiError } from '../../utils/ApiError';
import { hashPassword, verifyPassword } from '../../utils/password';
import { toPublicUser, type PublicUser } from '../auth/auth.service';
import type { ChangePasswordInput, UpdateProfileInput } from './users.validation';

export interface UploadedFile {
  buffer: Buffer;
  mimetype: string;
  originalname: string;
  size: number;
}

interface ImgbbResponse {
  success: boolean;
  data?: {
    url: string;
    display_url: string;
    thumb?: { url: string };
  };
  error?: { message?: string };
}

function users() {
  return getCollection<UserDoc>(COLLECTIONS.users);
}

async function getUserOrThrow(userId: string): Promise<UserDoc> {
  if (!ObjectId.isValid(userId)) {
    throw new ApiError(401, 'UNAUTHORIZED', 'Authentication required');
  }
  const user = await users().findOne({ _id: new ObjectId(userId) });
  if (!user) {
    throw new ApiError(404, 'USER_NOT_FOUND', 'User not found');
  }
  return user;
}

export async function getProfile(userId: string): Promise<PublicUser> {
  return toPublicUser(await getUserOrThrow(userId));
}

export async function updateProfile(
  userId: string,
  input: UpdateProfileInput,
): Promise<PublicUser> {
  const user = await getUserOrThrow(userId);
  const update: Partial<UserDoc> = { updatedAt: new Date() };

  if (input.name !== undefined) update.name = input.name.trim();
  if (input.phone !== undefined) update.phone = input.phone?.trim() || null;
  if (input.bio !== undefined) update.bio = input.bio?.trim() || null;

  await users().updateOne({ _id: user._id }, { $set: update });
  return toPublicUser({ ...user, ...update });
}

export async function changePassword(
  userId: string,
  input: ChangePasswordInput,
): Promise<void> {
  const user = await getUserOrThrow(userId);

  if (user.passwordHash) {
    if (!input.currentPassword) {
      throw new ApiError(400, 'CURRENT_PASSWORD_REQUIRED', 'Current password is required');
    }
    const valid = await verifyPassword(input.currentPassword, user.passwordHash);
    if (!valid) {
      throw new ApiError(400, 'INVALID_CURRENT_PASSWORD', 'Current password is incorrect');
    }
  }

  const passwordHash = await hashPassword(input.newPassword);
  await users().updateOne(
    { _id: user._id },
    { $set: { passwordHash, updatedAt: new Date() } },
  );

  await getCollection<RefreshTokenDoc>(COLLECTIONS.refreshTokens).updateMany(
    { userId: user._id, revokedAt: null },
    { $set: { revokedAt: new Date() } },
  );
}

export async function uploadAvatar(
  userId: string,
  file: UploadedFile | undefined,
): Promise<PublicUser> {
  if (!file) {
    throw new ApiError(400, 'FILE_REQUIRED', 'Image file is required');
  }
  if (!file.mimetype.startsWith('image/')) {
    throw new ApiError(400, 'INVALID_FILE_TYPE', 'Only image uploads are allowed');
  }
  if (file.size > 5 * 1024 * 1024) {
    throw new ApiError(400, 'FILE_TOO_LARGE', 'Image must be 5MB or smaller');
  }
  if (!env.imgbbApiKey) {
    throw ApiError.serviceUnavailable(
      'IMAGE_UPLOAD_NOT_CONFIGURED',
      'Image uploads are not configured. Add IMGBB_API_KEY to the server environment.',
    );
  }

  const user = await getUserOrThrow(userId);
  const form = new FormData();
  form.append('image', file.buffer.toString('base64'));

  const response = await fetch(
    `https://api.imgbb.com/1/upload?key=${encodeURIComponent(env.imgbbApiKey)}`,
    { method: 'POST', body: form },
  );
  const payload = (await response.json().catch(() => null)) as ImgbbResponse | null;

  if (!response.ok || !payload?.success || !payload.data?.url) {
    throw new ApiError(
      502,
      'IMAGE_UPLOAD_FAILED',
      payload?.error?.message ?? 'Image upload failed',
    );
  }

  const image = payload.data.url;
  await users().updateOne(
    { _id: user._id },
    { $set: { image, updatedAt: new Date() } },
  );

  return toPublicUser({ ...user, image });
}
