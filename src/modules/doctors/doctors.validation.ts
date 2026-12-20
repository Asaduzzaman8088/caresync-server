import { z } from 'zod';

const objectIdString = z.string().regex(/^[0-9a-fA-F]{24}$/, 'Invalid id');

const doctorProfileFields = {
  fullName: z.string().trim().min(2).max(150),
  departmentId: objectIdString.nullable().optional(),
  specialization: z.string().trim().min(2).max(150),
  qualifications: z.array(z.string().trim().min(1).max(150)).max(20).optional(),
  experience: z.coerce.number().int().min(0).max(70).optional(),
  licenseNumber: z.string().trim().max(100).nullable().optional(),
  licenseDocument: z.string().url().nullable().optional(),
  bio: z.string().trim().max(3000).nullable().optional(),
  consultationFee: z.coerce.number().int().min(0).max(10_000_000).optional(),
  clinicIds: z.array(objectIdString).max(20).optional(),
  location: z.string().trim().max(150).nullable().optional(),
  languages: z.array(z.string().trim().min(1).max(50)).max(20).optional(),
  isActive: z.boolean().optional(),
};

export const doctorProfileSchema = z.object({
  ...doctorProfileFields,
  qualifications: doctorProfileFields.qualifications.default([]),
  experience: doctorProfileFields.experience.default(0),
  consultationFee: doctorProfileFields.consultationFee.default(0),
  clinicIds: doctorProfileFields.clinicIds.default([]),
  languages: doctorProfileFields.languages.default([]),
});

export const updateDoctorProfileSchema = z
  .object(doctorProfileFields)
  .partial()
  .refine((value) => Object.keys(value).length > 0, {
    message: 'Provide at least one field to update',
  });

export const doctorQuerySchema = z
  .object({
    department: z.string().trim().max(100).optional(),
    minFee: z.coerce.number().int().min(0).optional(),
    maxFee: z.coerce.number().int().min(0).optional(),
    location: z.string().trim().max(150).optional(),
    search: z.string().trim().max(200).optional(),
    sort: z.enum(['rating', 'fee_asc', 'fee_desc', 'newest']).default('rating'),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(12),
  })
  .refine(
    (value) =>
      value.minFee === undefined || value.maxFee === undefined || value.minFee <= value.maxFee,
    { message: 'minFee cannot be greater than maxFee', path: ['minFee'] },
  );

export const verifyDoctorSchema = z
  .object({
    status: z.enum(['Approved', 'Rejected']),
    reason: z.string().trim().max(1000).optional(),
  })
  .superRefine((value, context) => {
    if (value.status === 'Rejected' && !value.reason) {
      context.addIssue({
        code: 'custom',
        message: 'A rejection reason is required',
        path: ['reason'],
      });
    }
  });

export const doctorStatusSchema = z.object({
  isActive: z.boolean(),
});

export type DoctorProfileInput = z.infer<typeof doctorProfileSchema>;
export type UpdateDoctorProfileInput = z.infer<typeof updateDoctorProfileSchema>;
export type DoctorQuery = z.infer<typeof doctorQuerySchema>;
export type VerifyDoctorInput = z.infer<typeof verifyDoctorSchema>;
