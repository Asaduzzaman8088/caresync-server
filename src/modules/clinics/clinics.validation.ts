import { z } from 'zod';

const clinicFields = {
  name: z.string().trim().min(2).max(150),
  address: z.string().trim().min(3).max(300),
  location: z.string().trim().max(150).optional(),
  phone: z.string().trim().max(30).optional(),
  description: z.string().trim().max(2000).optional(),
  image: z.string().url().optional(),
  latitude: z.coerce.number().min(-90).max(90).optional(),
  longitude: z.coerce.number().min(-180).max(180).optional(),
};

export const createClinicSchema = z
  .object({
    ...clinicFields,
    isActive: z.boolean().default(true),
  })
  .refine(
    (value) =>
      (value.latitude === undefined) === (value.longitude === undefined),
    { message: 'Provide both latitude and longitude, or neither' },
  );

export const updateClinicSchema = z
  .object({
    ...clinicFields,
    isActive: z.boolean().optional(),
  })
  .partial()
  .refine((value) => Object.keys(value).length > 0, {
    message: 'Provide at least one field to update',
  })
  .refine(
    (value) =>
      (value.latitude === undefined) === (value.longitude === undefined),
    { message: 'Provide both latitude and longitude, or neither' },
  );

export type CreateClinicInput = z.infer<typeof createClinicSchema>;
export type UpdateClinicInput = z.infer<typeof updateClinicSchema>;
