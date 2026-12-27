import { z } from 'zod';

export const signupSchema = z.object({
  email: z
    .string({
      error: (issue) => (issue.input === undefined ? 'Email is required' : 'Invalid email address'),
    })
    .trim()
    .max(255)
    .email('Invalid email address')
    .transform((value) => value.toLowerCase()),
  password: z
    .string({
      error: (issue) =>
        issue.input === undefined ? 'Password is required' : 'Password must be a string',
    })
    .min(8, 'Password must be at least 8 characters long')
    .max(128, 'Password must be at most 128 characters long'),
  username: z
    .string()
    .trim()
    .min(3, 'Username must be at least 3 characters long')
    .max(32, 'Username must be at most 32 characters long')
    .regex(
      /^[a-zA-Z0-9_-]+$/,
      'Username may only contain letters, numbers, underscores, and hyphens'
    )
    .optional(),
  displayName: z.string().trim().min(1).max(80).optional(),
  name: z.string().trim().min(1).max(80).optional(),
  role: z.string().trim().max(32).optional(),
});

export const loginSchema = z.object({
  email: z
    .string({
      error: (issue) => (issue.input === undefined ? 'Email is required' : 'Invalid email address'),
    })
    .trim()
    .max(255)
    .email('Invalid email address')
    .transform((value) => value.toLowerCase()),
  password: z
    .string({
      error: (issue) =>
        issue.input === undefined ? 'Password is required' : 'Password must be a string',
    })
    .min(1, 'Password is required')
    .max(128),
});

export type SignupInput = z.infer<typeof signupSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
