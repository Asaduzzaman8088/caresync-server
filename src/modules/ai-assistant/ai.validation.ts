import { z } from 'zod';

const historyEntrySchema = z.object({
  role: z.enum(['user', 'assistant']),
  content: z.string().trim().min(1).max(2000),
});

export const symptomCheckerSchema = z.object({
  symptoms: z
    .string()
    .trim()
    .min(10, 'Describe your symptoms in at least 10 characters')
    .max(2000),
  age: z.coerce.number().int().min(0).max(120).optional(),
  gender: z.enum(['Male', 'Female', 'Other', 'Prefer not to say']).optional(),
  duration: z.string().trim().max(100).optional(),
  additionalContext: z.string().trim().max(1000).optional(),
  history: z.array(historyEntrySchema).max(10).optional(),
});

export const chatSchema = symptomCheckerSchema.extend({
  symptoms: z.string().trim().min(1, 'Enter a message').max(2000),
}).refine((input) => Boolean(input.history?.length) || input.symptoms.length >= 10, {
  path: ['symptoms'],
  message: 'Describe your symptoms in at least 10 characters to start a conversation',
});

export const aiAnalysisSchema = z.object({
  summary: z.string().trim().min(1),
  possibleConditions: z.array(z.string()).max(12).default([]),
  urgency: z.enum(['Emergency', 'Urgent', 'Routine', 'Self-care']),
  recommendedSpecialties: z.array(z.string()).max(6).default([]),
  selfCareTips: z.array(z.string()).max(12).default([]),
  redFlags: z.array(z.string()).max(12).default([]),
});

export type SymptomCheckerInput = z.infer<typeof symptomCheckerSchema>;
export type AiAnalysis = z.infer<typeof aiAnalysisSchema>;
