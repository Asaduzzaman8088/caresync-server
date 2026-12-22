import { z } from 'zod';

const objectIdString = z.string().regex(/^[0-9a-fA-F]{24}$/, 'Invalid id');
const dateString = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be YYYY-MM-DD');

export const createAppointmentSchema = z.object({
  slotId: objectIdString,
  symptoms: z.string().trim().min(10, 'Describe symptoms in at least 10 characters').max(2000),
  medicalHistory: z.string().trim().max(3000).nullable().optional(),
});

export const appointmentQuerySchema = z.object({
  status: z
    .enum(['Pending', 'Confirmed', 'In-Progress', 'Completed', 'Cancelled'])
    .optional(),
  paymentStatus: z.enum(['Pending', 'Paid', 'Failed', 'Refunded']).optional(),
  doctorId: objectIdString.optional(),
  patientId: objectIdString.optional(),
  from: dateString.optional(),
  to: dateString.optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

export const cancelAppointmentSchema = z.object({
  reason: z.string().trim().min(3, 'Provide a cancellation reason').max(500),
});

export const updateAppointmentStatusSchema = z.object({
  status: z.enum(['Confirmed', 'In-Progress', 'Completed', 'Cancelled']),
  cancellationReason: z.string().trim().max(500).optional(),
});

export const meetingSchema = z.object({
  meetingUrl: z.string().trim().max(2048).url().refine((value) => {
    try { const url = new URL(value); return url.protocol === 'https:' && !url.username && !url.password; }
    catch { return false; }
  }, 'Use a valid HTTPS meeting link'),
});

export type CreateAppointmentInput = z.infer<typeof createAppointmentSchema>;
export type AppointmentQuery = z.infer<typeof appointmentQuerySchema>;
export type CancelAppointmentInput = z.infer<typeof cancelAppointmentSchema>;
export type UpdateAppointmentStatusInput = z.infer<typeof updateAppointmentStatusSchema>;
