import type { NextFunction, Request, Response } from 'express';
import { answerMatchQuestion } from '../services/ai/askMatch.service';
import { getMatchChatMessages, postMatchChatMessage } from '../services/chat.service';
import { AppError } from '../utils/AppError';
import type { AskMatchInput, CreateChatMessageInput } from '../validators/phase5.validator';

export async function handleAskMatch(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const matchId = req.params.id ?? '';
    const { question } = req.body as AskMatchInput;
    const result = await answerMatchQuestion(matchId, question);
    res.status(200).json(result);
  } catch (error) {
    next(error);
  }
}

export async function handleGetMatchChat(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const matchId = req.params.id ?? '';
    const messages = await getMatchChatMessages(matchId);
    res.status(200).json({ matchId, messages });
  } catch (error) {
    next(error);
  }
}

export async function handlePostMatchChat(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    if (!req.user) {
      throw new AppError('Authentication required', 401, 'MISSING_AUTH_TOKEN');
    }

    const matchId = req.params.id ?? '';
    const { text } = req.body as CreateChatMessageInput;
    const message = await postMatchChatMessage(
      matchId,
      {
        id: req.user.id,
        username: req.user.username,
        displayName: req.user.displayName,
        role: req.user.role,
      },
      text
    );
    res.status(201).json({ message });
  } catch (error) {
    next(error);
  }
}
