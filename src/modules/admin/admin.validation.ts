import { z } from 'zod';

export const adminUserQuerySchema = z.object({
  role: z.enum(['Admin', 'Operator', 'User']).optional(),
  status: z.enum(['active', 'inactive']).optional(),
  search: z.string().trim().max(150).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

export const updateUserStatusSchema = z.object({
  isActive: z.boolean(),
});

export const updateUserRoleSchema = z.object({
  role: z.enum(['Admin', 'Operator', 'User']),
});

export const adminDoctorQuerySchema = z.object({
  verificationStatus: z.enum(['Pending', 'Approved', 'Rejected']).optional(),
  isActive: z.enum(['true', 'false']).optional(),
  departmentId: z.string().regex(/^[0-9a-fA-F]{24}$/, 'Invalid department id').optional(),
  search: z.string().trim().max(150).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

export type AdminUserQuery = z.infer<typeof adminUserQuerySchema>;
export type UpdateUserStatusInput = z.infer<typeof updateUserStatusSchema>;
export type AdminDoctorQuery = z.infer<typeof adminDoctorQuerySchema>;
