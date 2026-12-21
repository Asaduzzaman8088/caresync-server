import { Router } from 'express';
import { z } from 'zod';
import { getCollection } from '../../config/db';
import { COLLECTIONS } from '../../config/indexes';
import { supportRateLimiter } from '../../middleware/rateLimiter';
import { validateBody, validateQuery } from '../../middleware/validate';
import { sendCreated, sendSuccess } from '../../utils/ApiResponse';
import { asyncHandler } from '../../utils/asyncHandler';
import { buildPaginationMeta } from '../../utils/helpers';

const ticketSchema = z.object({
  name: z.string().trim().min(2).max(120),
  email: z.string().trim().email().max(254),
  subject: z.string().trim().min(3).max(160),
  message: z.string().trim().min(10).max(3000),
});

type TicketInput = z.infer<typeof ticketSchema>;
type Ticket = TicketInput & { createdAt: Date };

const tickets = () => getCollection<Ticket>(COLLECTIONS.supportTickets);
const ticketQuery = z.object({
  page: z.coerce.number().int().min(1).max(100_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(10),
});

export const supportRouter = Router();

supportRouter.post('/tickets', supportRateLimiter, validateBody(ticketSchema), asyncHandler(async (req, res) => {
  const input = req.body as TicketInput;
  const { insertedId } = await tickets().insertOne({ ...input, createdAt: new Date() });
  sendCreated(res, { reference: `CS-${insertedId.toHexString()}` });
}));

export const supportInboxRouter = Router();

supportInboxRouter.get('/', validateQuery(ticketQuery), asyncHandler(async (req, res) => {
  const { page, pageSize } = req.query as unknown as z.infer<typeof ticketQuery>;
  const [items, total] = await Promise.all([
    tickets().find().sort({ createdAt: -1, _id: -1 }).skip((page - 1) * pageSize).limit(pageSize).toArray(),
    tickets().countDocuments(),
  ]);
  sendSuccess(res, {
    tickets: items.map(({ _id, ...ticket }) => ({ ...ticket, reference: `CS-${_id.toHexString()}` })),
    pagination: buildPaginationMeta(page, pageSize, total),
  });
}));
