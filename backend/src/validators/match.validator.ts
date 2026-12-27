import { ExtraType, WicketType } from '@prisma/client';
import { z } from 'zod';

export const SIMULATION_OUTCOMES = [
  'DOT',
  'SINGLE',
  'TWO',
  'THREE',
  'FOUR',
  'SIX',
  'WICKET',
  'WIDE',
  'NO_BALL',
  'BYE',
  'LEG_BYE',
] as const;

export type SimulationOutcome = (typeof SIMULATION_OUTCOMES)[number];

export const matchParamsSchema = z.object({
  id: z.string().trim().min(1, 'Match id is required').max(64, 'Match id is too long'),
});

export const sinceQueryValueSchema = z
  .string()
  .trim()
  .max(20, 'since must be a non-negative integer')
  .regex(/^\d+$/, 'since must be a non-negative integer')
  .transform((value) => Number(value))
  .refine(
    (num) => Number.isSafeInteger(num) && num >= 0,
    'since must be a non-negative integer'
  );

export const ballsQuerySchema = z.object({
  since: z.union([z.undefined(), sinceQueryValueSchema]).transform((value) => value ?? 0),
});

export const simulateMatchSchema = z
  .object({
    outcome: z.enum(SIMULATION_OUTCOMES).optional(),
    count: z.number().int().min(1).max(20).default(1),
    runsScored: z.number().int().min(0).max(6).optional(),
    extras: z.number().int().min(0).max(7).optional(),
    extraType: z.nativeEnum(ExtraType).optional(),
    isWicket: z.boolean().optional(),
    wicketType: z.nativeEnum(WicketType).optional(),
    dismissedPlayer: z.string().trim().min(1).max(80).optional(),
    batsmanName: z.string().trim().min(1).max(80).optional(),
    nonStrikerName: z.string().trim().min(1).max(80).optional(),
    bowlerName: z.string().trim().min(1).max(80).optional(),
    commentary: z.string().trim().min(1).max(500).optional(),
    resetIfCompleted: z.boolean().default(false),
  })
  .superRefine((data, ctx) => {
    const hasCustomFields =
      data.runsScored !== undefined ||
      data.extras !== undefined ||
      data.extraType !== undefined ||
      data.isWicket !== undefined ||
      data.wicketType !== undefined;

    if (data.outcome !== undefined && hasCustomFields) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['outcome'],
        message: 'Provide either outcome preset or custom delivery fields, not both',
      });
    }

    if (data.count > 1 && hasCustomFields) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['count'],
        message: 'Custom delivery fields are only supported when count is 1',
      });
    }
  });

export type SimulateMatchInput = z.infer<typeof simulateMatchSchema>;
