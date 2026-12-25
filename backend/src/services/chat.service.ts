import { ChatMessageType, type UserRole } from '@prisma/client';
import { prisma } from '../config/prisma';
import { matchEventBus, type SerializedChatMessage } from '../events/matchEventBus';
import { AppError } from '../utils/AppError';
import { moderateChatMessage } from './ai/moderation.service';
import { ensureMatchExists } from './match.service';

export interface ChatAuthor {
  id: string;
  username: string;
  displayName: string | null;
  role: UserRole;
}

/**
 * Moderate, persist, and broadcast a match-specific fan chat message.
 */
export async function postMatchChatMessage(
  matchId: string,
  author: ChatAuthor,
  text: string
): Promise<SerializedChatMessage> {
  await ensureMatchExists(matchId);

  const moderation = await moderateChatMessage(text);
  if (!moderation.allowed) {
    throw new AppError(moderation.reason, 422, 'MODERATION_REJECTED', {
      category: moderation.category,
    });
  }

  const messageType =
    author.role === 'ADMIN' ? ChatMessageType.MODERATOR : ChatMessageType.USER;

  const created = await prisma.chatMessage.create({
    data: {
      matchId,
      userId: author.id,
      type: messageType,
      content: text,
    },
    include: {
      user: {
        select: {
          id: true,
          username: true,
          displayName: true,
        },
      },
    },
  });

  const serialized: SerializedChatMessage = {
    id: created.id,
    matchId: created.matchId,
    userId: created.userId,
    username: created.user.username,
    displayName: created.user.displayName,
    type: created.type,
    text: created.content,
    createdAt: created.createdAt,
  };

  matchEventBus.publishChat({
    type: 'chat',
    matchId: serialized.matchId,
    message: serialized,
  });

  return serialized;
}

/**
 * Retrieve persisted non-deleted chat messages for a match in ascending chronological order.
 */
export async function getMatchChatMessages(
  matchId: string,
  limit = 50
): Promise<SerializedChatMessage[]> {
  await ensureMatchExists(matchId);

  const rows = await prisma.chatMessage.findMany({
    where: {
      matchId,
      isDeleted: false,
    },
    orderBy: { createdAt: 'desc' },
    take: limit,
    include: {
      user: {
        select: {
          id: true,
          username: true,
          displayName: true,
        },
      },
    },
  });

  return rows.reverse().map((row) => ({
    id: row.id,
    matchId: row.matchId,
    userId: row.userId,
    username: row.user.username,
    displayName: row.user.displayName,
    type: row.type,
    text: row.content,
    createdAt: row.createdAt,
  }));
}
