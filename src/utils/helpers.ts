import type { PaginationMeta } from '../types/domain';
import { ApiError } from './ApiError';

const UNIT_SECONDS: Record<'s' | 'm' | 'h' | 'd', number> = {
  s: 1,
  m: 60,
  h: 3600,
  d: 86_400,
};

export function parseDurationSeconds(value: string): number {
  const match = /^(\d+)([smhd])?$/i.exec(value.trim());
  if (!match) {
    throw new Error(`Invalid duration "${value}" (expected e.g. 900, 15m, 12h, 7d)`);
  }
  const amount = Number(match[1]);
  const unit = (match[2]?.toLowerCase() ?? 's') as 's' | 'm' | 'h' | 'd';
  return amount * UNIT_SECONDS[unit];
}

export function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function occupiedSlotMinutes(startAt: Date, endAt: Date): number[] {
  const start = Math.floor(startAt.getTime() / 60_000);
  const end = Math.floor(endAt.getTime() / 60_000);
  return Array.from({ length: end - start }, (_, index) => start + index);
}

function firstValue(value: unknown): string | undefined {
  if (typeof value === 'string') return value;
  if (Array.isArray(value) && typeof value[0] === 'string') return value[0];
  return undefined;
}

function parsePositiveInt(
  value: unknown,
  name: string,
  fallback: number,
  max?: number,
): number {
  const raw = firstValue(value);
  if (raw === undefined || raw === '') return fallback;
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < 1 || (max !== undefined && parsed > max)) {
    throw ApiError.badRequest(`Invalid "${name}" query parameter`);
  }
  return parsed;
}

export interface PaginationInput {
  page: number;
  pageSize: number;
  skip: number;
  limit: number;
}

export function parsePagination(
  query: Record<string, unknown>,
  defaultPageSize = 20,
  maxPageSize = 100,
): PaginationInput {
  const page = parsePositiveInt(query.page, 'page', 1);
  const pageSize = parsePositiveInt(query.pageSize, 'pageSize', defaultPageSize, maxPageSize);
  return { page, pageSize, skip: (page - 1) * pageSize, limit: pageSize };
}

export function buildPaginationMeta(
  page: number,
  pageSize: number,
  total: number,
): PaginationMeta {
  return {
    page,
    pageSize,
    total,
    totalPages: total === 0 ? 0 : Math.ceil(total / pageSize),
  };
}

export function combineDateTime(date: string, time: string): Date {
  const dateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  const timeMatch = /^(\d{2}):(\d{2})$/.exec(time);
  if (!dateMatch || !timeMatch) {
    throw ApiError.badRequest('Invalid date or time (expected YYYY-MM-DD and HH:mm)');
  }

  const year = Number(dateMatch[1]);
  const month = Number(dateMatch[2]);
  const day = Number(dateMatch[3]);
  const hour = Number(timeMatch[1]);
  const minute = Number(timeMatch[2]);

  const result = new Date(Date.UTC(year, month - 1, day, hour, minute));
  if (
    result.getUTCFullYear() !== year ||
    result.getUTCMonth() !== month - 1 ||
    result.getUTCDate() !== day ||
    result.getUTCHours() !== hour ||
    result.getUTCMinutes() !== minute
  ) {
    throw ApiError.badRequest('Invalid date or time');
  }

  return result;
}

export function addMinutes(date: Date, minutes: number): Date {
  return new Date(date.getTime() + minutes * 60_000);
}

export function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function slugify(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}
