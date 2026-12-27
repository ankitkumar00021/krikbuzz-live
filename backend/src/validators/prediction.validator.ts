import { z } from 'zod';

export const PREDICTION_BUCKETS = ['0-5', '6-10', '11+'] as const;

export type OverRunBucket = (typeof PREDICTION_BUCKETS)[number];

export const createPredictionSchema = z.object({
  innings: z
    .number({
      error: (issue) => (issue.input === undefined ? 'innings is required' : 'innings must be 1 or 2'),
    })
    .int('innings must be an integer')
    .refine((value) => value === 1 || value === 2, 'innings must be 1 or 2'),
  over: z
    .number({
      error: (issue) =>
        issue.input === undefined ? 'over is required' : 'over must be a non-negative integer',
    })
    .int('over must be an integer')
    .min(0, 'over must be greater than or equal to 0')
    .max(1000, 'over is out of valid range'),
  bucket: z.enum(PREDICTION_BUCKETS, {
    error: 'bucket must be one of 0-5, 6-10, 11+',
  }),
});

export type CreatePredictionInput = z.infer<typeof createPredictionSchema>;
