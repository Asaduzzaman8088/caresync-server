import { z } from 'zod';

const objectIdString = z.string().regex(/^[0-9a-fA-F]{24}$/, 'Invalid id');
const dateString = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be YYYY-MM-DD');

export const createCheckoutSessionSchema = z.object({
  appointmentId: objectIdString,
});

export const transactionQuerySchema = z.object({
  paymentStatus: z.enum(['Pending', 'Paid', 'Failed', 'Refunded']).optional(),
  search: z.string().trim().max(200).optional(),
  appointmentId: objectIdString.optional(),
  doctorId: objectIdString.optional(),
  patientId: objectIdString.optional(),
  from: dateString.optional(),
  to: dateString.optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

export type CreateCheckoutSessionInput = z.infer<typeof createCheckoutSessionSchema>;
export type TransactionQuery = z.infer<typeof transactionQuerySchema>;
