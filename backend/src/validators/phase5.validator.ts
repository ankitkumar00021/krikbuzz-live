import { z } from 'zod';

export const askMatchSchema = z.object({
  question: z
    .string({
      error: (issue) =>
        issue.input === undefined ? 'question is required' : 'question must be a string',
    })
    .trim()
    .min(2, 'question must be at least 2 characters long')
    .max(500, 'question must be at most 500 characters long'),
});

export const createChatMessageSchema = z.object({
  text: z
    .string({
      error: (issue) => (issue.input === undefined ? 'text is required' : 'text must be a string'),
    })
    .trim()
    .min(1, 'Chat message cannot be empty')
    .max(300, 'Chat message must be at most 300 characters long'),
});

export type AskMatchInput = z.infer<typeof askMatchSchema>;
export type CreateChatMessageInput = z.infer<typeof createChatMessageSchema>;
