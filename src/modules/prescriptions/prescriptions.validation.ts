import { z } from 'zod';

const objectIdString = z.string().regex(/^[0-9a-fA-F]{24}$/, 'Invalid id');
const dateString = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be YYYY-MM-DD');

export const medicationSchema = z.object({
  name: z.string().trim().min(1).max(200),
  dosage: z.string().trim().min(1).max(100),
  frequency: z.string().trim().min(1).max(100),
  duration: z.string().trim().min(1).max(100),
  notes: z.string().trim().max(500).nullable().optional(),
});

export const createPrescriptionSchema = z.object({
  appointmentId: objectIdString,
  diagnosis: z.string().trim().min(2).max(1000),
  medications: z.array(medicationSchema).min(1).max(20),
  instructions: z.string().trim().max(2000).nullable().optional(),
  consultationNotes: z.string().trim().max(4000).nullable().optional(),
});

export const updatePrescriptionSchema = z
  .object({
    diagnosis: z.string().trim().min(2).max(1000).optional(),
    medications: z.array(medicationSchema).min(1).max(20).optional(),
    instructions: z.string().trim().max(2000).nullable().optional(),
    consultationNotes: z.string().trim().max(4000).nullable().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, {
    message: 'Provide at least one field to update',
  });

export const prescriptionQuerySchema = z.object({
  patientId: objectIdString.optional(),
  doctorId: objectIdString.optional(),
  appointmentId: objectIdString.optional(),
  from: dateString.optional(),
  to: dateString.optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

export type CreatePrescriptionInput = z.infer<typeof createPrescriptionSchema>;
export type UpdatePrescriptionInput = z.infer<typeof updatePrescriptionSchema>;
export type PrescriptionQuery = z.infer<typeof prescriptionQuerySchema>;
