import { ObjectId } from 'mongodb';
import { ApiError } from './ApiError';

export function toObjectId(value: string, field = 'id'): ObjectId {
  if (!ObjectId.isValid(value)) {
    throw new ApiError(400, 'INVALID_ID', `Invalid ${field}`);
  }
  return new ObjectId(value);
}

export function maybeObjectId(value: unknown): ObjectId | null {
  if (typeof value !== 'string' || !ObjectId.isValid(value)) return null;
  return new ObjectId(value);
}

export function idString(value: ObjectId | string): string {
  return typeof value === 'string' ? value : value.toHexString();
}
