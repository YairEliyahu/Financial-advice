import { z } from 'zod';

export const feedbackKinds = ['bug', 'improvement', 'question'] as const;
export type FeedbackKind = (typeof feedbackKinds)[number];
export const feedbackStatuses = ['open', 'done'] as const;
export type FeedbackStatus = (typeof feedbackStatuses)[number];

function safeAppPath(value: string): boolean {
  if (!value.startsWith('/') || value.startsWith('//')) return false;
  if (value.includes('://') || value.includes('\\') || value.includes('#') || value.includes('@')) return false;
  if (/[\u0000-\u001F\u007F]/.test(value)) return false;
  return true;
}

export const createFeedbackSchema = z
  .object({
    path: z.string().trim().min(1).max(500).refine(safeAppPath),
    body: z.string().trim().min(1).max(2000),
    kind: z.enum(feedbackKinds).nullable().optional(),
    viewport: z.string().regex(/^\d{2,5}x\d{2,5}$/),
  })
  .strict();

export const patchFeedbackSchema = z
  .object({
    status: z.enum(feedbackStatuses),
  })
  .strict();
