import { z } from 'zod';

const objectIdString = z.string().regex(/^[0-9a-fA-F]{24}$/, 'Invalid id');
const dateString = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be YYYY-MM-DD');
const timeString = z.string().regex(/^\d{2}:\d{2}$/, 'Time must be HH:mm');

export const createSlotSchema = z
  .object({
    clinicId: objectIdString,
    date: dateString,
    startTime: timeString,
    endTime: timeString,
    consultationFee: z.coerce.number().int().min(0).max(10_000_000).optional(),
    consultationMode: z.enum(['Online', 'In-Person']).default('In-Person'),
  })
  .refine((value) => value.startTime < value.endTime, {
    message: 'endTime must be after startTime',
    path: ['endTime'],
  });

export const updateSlotSchema = z
  .object({
    clinicId: objectIdString.optional(),
    date: dateString.optional(),
    startTime: timeString.optional(),
    endTime: timeString.optional(),
    consultationFee: z.coerce.number().int().min(0).max(10_000_000).optional(),
    consultationMode: z.enum(['Online', 'In-Person']).optional(),
  })
  .refine((value) => Object.keys(value).length > 0, {
    message: 'Provide at least one field to update',
  });

export const slotQuerySchema = z.object({
  doctorId: objectIdString.optional(),
  clinicId: objectIdString.optional(),
  date: dateString.optional(),
  from: dateString.optional(),
  to: dateString.optional(),
  status: z.enum(['Available', 'Reserved', 'Booked']).optional(),
  mine: z.enum(['true', 'false']).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

export type CreateSlotInput = z.infer<typeof createSlotSchema>;
export type UpdateSlotInput = z.infer<typeof updateSlotSchema>;
export type SlotQuery = z.infer<typeof slotQuerySchema>;
