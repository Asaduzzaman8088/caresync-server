import { z } from 'zod';

const objectIdString = z.string().regex(/^[0-9a-fA-F]{24}$/, 'Invalid id');

export const wishlistDoctorParamsSchema = z.object({
  doctorId: objectIdString,
});

export type WishlistDoctorParams = z.infer<typeof wishlistDoctorParamsSchema>;
