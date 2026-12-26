import { AlertTriangle, Clock, MessageSquare, Send, ShieldCheck } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ConnectionBanner } from '../components/ConnectionBanner';
import { MatchSubNav } from '../components/MatchSubNav';
import { EmptyState, ErrorBanner, PageSkeleton } from '../components/Skeleton';
import { useAuth } from '../context/AuthContext';
import { useMatchStream } from '../hooks/useMatchStream';
import { extractApiError, fetchMatchChat, postMatchChat } from '../services/api';
import type { ChatMessageItem } from '../types/api';

const MAX_CHAT_CHARS = 300;

export function FanChatPage() {
  const { id } = useParams<{ id: string }>();
  const matchId = id ?? 'demo';
  const { user, isAuthenticated } = useAuth();

  const [messages, setMessages] = useState<ChatMessageItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [feedback, setFeedback] = useState<{
    kind: 'moderation' | 'ratelimit' | 'error';
    message: string;
  } | null>(null);
  const [cooldownSeconds, setCooldownSeconds] = useState(0);

  const listEndRef = useRef<HTMLDivElement | null>(null);

  const loadChat = useCallback(async () => {
    setLoadError(null);
    try {
      const history = await fetchMatchChat(matchId);
      setMessages(history);
    } catch (err) {
      setLoadError(extractApiError(err, 'Failed to load chat messages').message);
    } finally {
      setLoading(false);
    }
  }, [matchId]);

  useEffect(() => {
    setLoading(true);
    void loadChat();
  }, [loadChat]);

  useEffect(() => {
    if (cooldownSeconds <= 0) return;
    const timer = window.setTimeout(() => {
      setCooldownSeconds((prev) => Math.max(0, prev - 1));
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [cooldownSeconds]);

  const handleChatReceived = useCallback((incoming: ChatMessageItem) => {
    setMessages((prev) => {
      if (prev.some((m) => m.id === incoming.id)) {
        return prev;
      }
      return [...prev, incoming];
    });
  }, []);

  const stream = useMatchStream({
    matchId,
    enabled: Boolean(matchId),
    onChatReceived: handleChatReceived,
  });

  useEffect(() => {
    listEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [messages.length]);

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = text.trim();
    if (!trimmed || sending || !isAuthenticated) return;

    setSending(true);
    setFeedback(null);
    try {
      const created = await postMatchChat(matchId, trimmed);
      setMessages((prev) =>
        prev.some((m) => m.id === created.id) ? prev : [...prev, created]
      );
      setText('');
    } catch (err) {
      const apiErr = extractApiError(err, 'Failed to send message');
      if (apiErr.status === 422) {
        setFeedback({
          kind: 'moderation',
          message: `Blocked by moderation: ${apiErr.message}`,
        });
      } else if (apiErr.status === 429) {
        const waitSec = apiErr.retryAfterSeconds ?? 10;
        setCooldownSeconds(waitSec);
        setFeedback({
          kind: 'ratelimit',
          message: `${apiErr.message}. Please wait ${waitSec}s before sending another message.`,
        });
      } else {
        setFeedback({
          kind: 'error',
          message: apiErr.message,
        });
      }
    } finally {
      setSending(false);
    }
  };

  if (loading) {
    return <PageSkeleton label="Loading fan chat..." />;
  }

  if (loadError) {
    return (
      <div className="space-y-4">
        <MatchSubNav matchId={matchId} />
        <ErrorBanner title="Chat unavailable" message={loadError} onRetry={loadChat} />
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <MatchSubNav matchId={matchId} />
      <ConnectionBanner
        status={stream.connectionStatus}
        reconnectAttempt={stream.reconnectAttempt}
        lastSeq={stream.lastSeq}
        errorMessage={stream.errorMessage}
        onReconnect={stream.reconnectNow}
      />

      <section
        aria-label="Live fan chat"
        className="flex flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-5 py-3.5">
          <h1 className="flex items-center gap-2 text-base font-bold text-slate-900">
            <MessageSquare className="h-5 w-5 text-blue-600" aria-hidden="true" />
            Live Fan Chat — {matchId}
          </h1>
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700">
            <ShieldCheck className="h-4 w-4" aria-hidden="true" />
            AI Moderated · Max 5 msgs / 10s
          </span>
        </div>

        {/* Message List */}
        <div className="h-96 space-y-3 overflow-y-auto bg-slate-50/70 p-4">
          {messages.length === 0 ? (
            <EmptyState
              icon={<MessageSquare className="h-5 w-5" />}
              title="No fan chat messages yet"
              description="Start the match conversation below. Keep banter clean and respectful."
            />
          ) : (
            messages.map((msg) => {
              const isOwn = user?.id === msg.userId;
              const formattedTime = new Date(msg.createdAt).toLocaleTimeString([], {
                hour: '2-digit',
                minute: '2-digit',
                second: '2-digit',
              });

              return (
                <article
                  key={msg.id}
                  className={`rounded-lg border px-3.5 py-2.5 text-sm ${
                    isOwn
                      ? 'ml-auto max-w-xl border-blue-200 bg-blue-50/90'
                      : 'mr-auto max-w-xl border-slate-200 bg-white'
                  }`}
                >
                  <div className="flex items-center justify-between gap-3 text-xs">
                    <div className="flex items-center gap-1.5 font-semibold text-slate-900">
                      <span>{msg.displayName ?? msg.username}</span>
                      <span className="font-normal text-slate-500">@{msg.username}</span>
                      {msg.type === 'MODERATOR' && (
                        <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                          ADMIN
                        </span>
                      )}
                    </div>
                    <time
                      dateTime={msg.createdAt}
                      className="text-[11px] text-slate-400 tabular-nums"
                    >
                      {formattedTime}
                    </time>
                  </div>
                  <p className="mt-1 break-words text-slate-800">{msg.text}</p>
                </article>
              );
            })
          )}
          <div ref={listEndRef} />
        </div>

        {/* Composer */}
        <div className="border-t border-slate-200 bg-white p-4">
          {feedback && (
            <div
              role="alert"
              className={`mb-3 flex items-start gap-2 rounded-lg border px-3 py-2 text-xs font-medium ${
                feedback.kind === 'ratelimit'
                  ? 'border-amber-200 bg-amber-50 text-amber-900'
                  : 'border-rose-200 bg-rose-50 text-rose-900'
              }`}
            >
              {feedback.kind === 'ratelimit' ? (
                <Clock className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />
              ) : (
                <AlertTriangle
                  className="mt-0.5 h-4 w-4 shrink-0 text-rose-700"
                  aria-hidden="true"
                />
              )}
              <span>{feedback.message}</span>
            </div>
          )}

          {!isAuthenticated ? (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 text-sm">
              <span className="text-slate-700">
                Sign in to post in Fan Chat (your verified account username is used automatically).
              </span>
              <Link
                to="/login"
                className="rounded-lg bg-blue-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-blue-500"
              >
                Login to Chat
              </Link>
            </div>
          ) : (
            <form onSubmit={handleSend} className="space-y-2">
              <div className="flex items-center justify-between text-xs text-slate-500">
                <span>
                  Posting as <strong className="text-slate-800">@{user?.username}</strong>
                </span>
                <span className="tabular-nums">
                  {text.length}/{MAX_CHAT_CHARS}
                </span>
              </div>
              <div className="flex gap-2">
                <label htmlFor="chat-input" className="sr-only">
                  Chat message
                </label>
                <input
                  id="chat-input"
                  type="text"
                  maxLength={MAX_CHAT_CHARS}
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  placeholder="Share your reaction to the live match..."
                  className="flex-1 rounded-lg border border-slate-300 px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={sending || text.trim().length === 0 || cooldownSeconds > 0}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-blue-500 disabled:cursor-not-allowed disabled:bg-slate-300 disabled:text-slate-600 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
                >
                  <Send className="h-4 w-4" aria-hidden="true" />
                  {cooldownSeconds > 0 ? `Wait ${cooldownSeconds}s` : sending ? 'Sending...' : 'Send'}
                </button>
              </div>
            </form>
          )}
        </div>
      </section>
    </div>
  );
}
