import { Bot, Send, Sparkles, User } from 'lucide-react';
import { useState } from 'react';
import { useParams } from 'react-router-dom';
import { MatchSubNav } from '../components/MatchSubNav';
import { ErrorBanner } from '../components/Skeleton';
import { askMatchQuestion, extractApiError } from '../services/api';

interface QaEntry {
  id: string;
  question: string;
  answer: string;
  unavailable: boolean;
  askedAt: string;
}

const SUGGESTED_QUESTIONS = [
  'Who is the top scorer?',
  'What is the current score and run rate?',
  'Who are the current batsmen?',
  'Who is the current bowler?',
  'Give me the recent over summary',
  'How many runs are required to win?',
];

export function AskMatchPage() {
  const { id } = useParams<{ id: string }>();
  const matchId = id ?? 'demo';

  const [question, setQuestion] = useState('');
  const [history, setHistory] = useState<QaEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<{ message: string; lastQuestion: string } | null>(null);

  const submitQuestion = async (rawQuestion: string) => {
    const trimmed = rawQuestion.trim();
    if (trimmed.length < 2 || loading) return;

    setLoading(true);
    setError(null);
    try {
      const answer = await askMatchQuestion(matchId, trimmed);
      const unavailable = /not available|no deliveries|not applicable/i.test(answer);
      setHistory((prev) => [
        ...prev,
        {
          id: `${Date.now()}_${prev.length}`,
          question: trimmed,
          answer,
          unavailable,
          askedAt: new Date().toLocaleTimeString([], {
            hour: '2-digit',
            minute: '2-digit',
          }),
        },
      ]);
      setQuestion('');
    } catch (err) {
      setError({
        message: extractApiError(err, 'Failed to get answer from Ask the Match').message,
        lastQuestion: trimmed,
      });
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void submitQuestion(question);
  };

  return (
    <div className="space-y-5">
      <MatchSubNav matchId={matchId} />

      <section
        aria-label="Ask the Match AI Assistant"
        className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
          <div>
            <h1 className="flex items-center gap-2 text-base font-bold text-slate-900">
              <Sparkles className="h-5 w-5 text-blue-600" aria-hidden="true" />
              Ask the Match — {matchId}
            </h1>
            <p className="mt-0.5 text-xs text-slate-600">
              Grounded strictly in live PostgreSQL match and delivery records.
            </p>
          </div>
        </div>

        {/* Suggested Questions */}
        <div className="mt-4">
          <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
            Suggested Questions
          </span>
          <div className="mt-2 flex flex-wrap gap-2">
            {SUGGESTED_QUESTIONS.map((q) => (
              <button
                key={q}
                type="button"
                disabled={loading}
                onClick={() => void submitQuestion(q)}
                className="rounded-full border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 transition hover:border-blue-300 hover:bg-blue-50 hover:text-blue-900 disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
              >
                {q}
              </button>
            ))}
          </div>
        </div>

        {/* Conversation History */}
        <div className="mt-5 space-y-4">
          {history.length === 0 && !loading && (
            <div className="rounded-lg border border-dashed border-slate-200 bg-slate-50 px-4 py-8 text-center text-sm text-slate-600">
              Ask any statistical question about this match or select one of the suggestions above.
            </div>
          )}

          {history.map((item) => (
            <div key={item.id} className="space-y-2 rounded-xl border border-slate-200 p-4">
              <div className="flex items-center justify-between gap-2 text-xs text-slate-500">
                <span className="inline-flex items-center gap-1.5 font-semibold text-slate-800">
                  <User className="h-3.5 w-3.5 text-blue-600" aria-hidden="true" />
                  {item.question}
                </span>
                <span className="tabular-nums">{item.askedAt}</span>
              </div>
              <div
                className={`flex items-start gap-2.5 rounded-lg px-3.5 py-2.5 text-sm ${
                  item.unavailable
                    ? 'border border-amber-200 bg-amber-50 text-amber-950'
                    : 'bg-slate-50 text-slate-800'
                }`}
              >
                <Bot className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" aria-hidden="true" />
                <p className="leading-relaxed">{item.answer}</p>
              </div>
            </div>
          ))}

          {loading && (
            <div
              role="status"
              aria-live="polite"
              className="flex items-center gap-2 rounded-lg border border-blue-200 bg-blue-50 px-4 py-3 text-sm text-blue-900"
            >
              <Sparkles className="h-4 w-4 animate-spin text-blue-600" aria-hidden="true" />
              Querying verified match statistics...
            </div>
          )}

          {error && (
            <ErrorBanner
              title="Question failed"
              message={error.message}
              onRetry={() => void submitQuestion(error.lastQuestion)}
            />
          )}
        </div>

        {/* Question Form */}
        <form onSubmit={handleSubmit} className="mt-5 flex gap-2 border-t border-slate-100 pt-4">
          <label htmlFor="ask-question-input" className="sr-only">
            Ask a question about the match
          </label>
          <input
            id="ask-question-input"
            type="text"
            maxLength={500}
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder="e.g., Who is the top scorer? or What is the current run rate?"
            className="flex-1 rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
          />
          <button
            type="submit"
            disabled={loading || question.trim().length < 2}
            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-blue-500 disabled:cursor-not-allowed disabled:bg-slate-300 disabled:text-slate-600 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
          >
            <Send className="h-4 w-4" aria-hidden="true" />
            Ask
          </button>
        </form>
      </section>
    </div>
  );
}
