import axios, { AxiosError } from 'axios';
import type {
  AuthResponse,
  ChatMessageItem,
  LeaderboardResponse,
  MatchPrediction,
  MatchSummary,
  PredictionBucket,
  PublicUser,
  SerializedBall,
} from '../types/api';

export function resolveApiBaseUrl(): string {
  const configured = (
    import.meta.env.VITE_API_URL ||
    import.meta.env.VITE_API_BASE_URL ||
    ''
  ).trim();

  if (configured) {
    const trimmed = configured.replace(/\/+$/, '');
    return trimmed.endsWith('/api') ? trimmed : `${trimmed}/api`;
  }

  return import.meta.env.PROD ? '/api' : 'http://localhost:4000/api';
}

const API_BASE_URL = resolveApiBaseUrl();
export const AUTH_TOKEN_STORAGE_KEY = 'krikbuzz_auth_token';

export const apiClient = axios.create({
  baseURL: API_BASE_URL,
  timeout: 12_000,
  headers: {
    'Content-Type': 'application/json',
  },
  withCredentials: true,
});

apiClient.interceptors.request.use((config) => {
  const token = localStorage.getItem(AUTH_TOKEN_STORAGE_KEY);
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

export interface ApiErrorInfo {
  status: number;
  code: string;
  message: string;
  retryAfterSeconds?: number;
}

interface BackendErrorPayload {
  error?: {
    code?: string;
    message?: string;
    details?: Array<{ path?: string; message?: string }>;
  };
}

export function extractApiError(error: unknown, fallbackMessage = 'Request failed'): ApiErrorInfo {
  if (error instanceof AxiosError) {
    const status = error.response?.status ?? 0;
    const payload = error.response?.data as BackendErrorPayload | undefined;
    const code = payload?.error?.code ?? (status === 0 ? 'NETWORK_ERROR' : 'API_ERROR');
    const detailMsg = payload?.error?.details?.[0]?.message;
    const message = detailMsg ?? payload?.error?.message ?? error.message ?? fallbackMessage;
    const retryAfterRaw = error.response?.headers?.['retry-after'];
    const retryAfterSeconds = retryAfterRaw ? Number(retryAfterRaw) : undefined;

    return {
      status,
      code,
      message,
      retryAfterSeconds: Number.isFinite(retryAfterSeconds) ? retryAfterSeconds : undefined,
    };
  }

  return {
    status: 0,
    code: 'UNKNOWN_ERROR',
    message: error instanceof Error ? error.message : fallbackMessage,
  };
}

export async function fetchHealthStatus(): Promise<{ status: string }> {
  const res = await apiClient.get<{ status: string }>('/health');
  return res.data;
}

export async function signupAccount(input: {
  email: string;
  password: string;
  username?: string;
  displayName?: string;
}): Promise<AuthResponse> {
  const res = await apiClient.post<AuthResponse>('/auth/signup', input);
  return res.data;
}

export async function loginAccount(input: {
  email: string;
  password: string;
}): Promise<AuthResponse> {
  const res = await apiClient.post<AuthResponse>('/auth/login', input);
  return res.data;
}

export async function fetchCurrentUser(): Promise<PublicUser> {
  const res = await apiClient.get<{ user: PublicUser }>('/auth/me');
  return res.data.user;
}

export async function fetchMatches(): Promise<MatchSummary[]> {
  const res = await apiClient.get<{ matches: MatchSummary[] }>('/matches');
  return res.data.matches;
}

export async function fetchMatchById(matchId: string): Promise<MatchSummary> {
  const res = await apiClient.get<{ match: MatchSummary }>(`/matches/${encodeURIComponent(matchId)}`);
  return res.data.match;
}

export async function fetchMatchBalls(matchId: string, since = 0): Promise<SerializedBall[]> {
  const res = await apiClient.get<{ balls: SerializedBall[] }>(
    `/matches/${encodeURIComponent(matchId)}/balls`,
    { params: { since } }
  );
  return res.data.balls;
}

export async function fetchUserPredictions(matchId: string): Promise<{
  matchId: string;
  cycle: number;
  predictions: MatchPrediction[];
}> {
  const res = await apiClient.get<{
    matchId: string;
    cycle: number;
    predictions: MatchPrediction[];
  }>(`/matches/${encodeURIComponent(matchId)}/predictions`);
  return res.data;
}

export async function submitOverPrediction(
  matchId: string,
  input: { innings: 1 | 2; over: number; bucket: PredictionBucket }
): Promise<MatchPrediction> {
  const res = await apiClient.post<{ prediction: MatchPrediction }>(
    `/matches/${encodeURIComponent(matchId)}/predictions`,
    input
  );
  return res.data.prediction;
}

export async function fetchLeaderboard(matchId: string): Promise<LeaderboardResponse> {
  const res = await apiClient.get<LeaderboardResponse>(
    `/matches/${encodeURIComponent(matchId)}/leaderboard`
  );
  return res.data;
}

export async function askMatchQuestion(matchId: string, question: string): Promise<string> {
  const res = await apiClient.post<{ answer: string }>(
    `/matches/${encodeURIComponent(matchId)}/ask`,
    { question }
  );
  return res.data.answer;
}

export async function fetchMatchChat(matchId: string): Promise<ChatMessageItem[]> {
  const res = await apiClient.get<{ messages: ChatMessageItem[] }>(
    `/matches/${encodeURIComponent(matchId)}/chat`
  );
  return res.data.messages;
}

export async function postMatchChat(matchId: string, text: string): Promise<ChatMessageItem> {
  const res = await apiClient.post<{ message: ChatMessageItem }>(
    `/matches/${encodeURIComponent(matchId)}/chat`,
    { text }
  );
  return res.data.message;
}

export async function simulateMatchDelivery(
  matchId: string,
  outcome?: string
): Promise<{ match: MatchSummary; latestBall: SerializedBall }> {
  const res = await apiClient.post<{ match: MatchSummary; latestBall: SerializedBall }>(
    `/matches/${encodeURIComponent(matchId)}/simulate`,
    outcome ? { outcome, resetIfCompleted: true } : { resetIfCompleted: true }
  );
  return res.data;
}
