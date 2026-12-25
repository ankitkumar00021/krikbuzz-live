import type { Server as HttpServer } from 'node:http';
import { WebSocketServer } from 'ws';
import { logger } from '../utils/logger';

export function attachWebSocketServer(httpServer: HttpServer): WebSocketServer {
  const wss = new WebSocketServer({
    server: httpServer,
    path: '/ws',
  });

  wss.on('connection', (socket, request) => {
    logger.debug('WebSocket client connected', {
      remoteAddress: request.socket.remoteAddress,
    });

    socket.on('error', (error) => {
      logger.warn('WebSocket client error', { error: error.message });
    });

    socket.on('close', () => {
      logger.debug('WebSocket client disconnected');
    });
  });

  wss.on('error', (error) => {
    logger.error('WebSocket server error', { error: error.message });
  });

  return wss;
}
