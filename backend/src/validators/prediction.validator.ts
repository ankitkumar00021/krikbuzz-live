import { z } from 'zod';

export const PREDICTION_BUCKETS = ['0-5', '6-10', '11+'] as const;

export type OverRunBucket = (typeof PREDICTION_BUCKETS)[number];

export const createPredictionSchema = z.object({
  innings: z
    .number({
      required_error: 'innings is required',
      invalid_type_error: 'innings must be 1 or 2',
    })
    .int('innings must be an integer')
    .refine((value) => value === 1 || value === 2, 'innings must be 1 or 2'),
  over: z
    .number({
      required_error: 'over is required',
      invalid_type_error: 'over must be a non-negative integer',
    })
    .int('over must be an integer')
    .min(0, 'over must be greater than or equal to 0'),
  bucket: z.enum(PREDICTION_BUCKETS, {
    errorMap: () => ({ message: 'bucket must be one of 0-5, 6-10, 11+' }),
  }),
});

export type CreatePredictionInput = z.infer<typeof createPredictionSchema>;
