import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import {
  AUTH_TOKEN_STORAGE_KEY,
  fetchCurrentUser,
  loginAccount,
  signupAccount,
} from '../services/api';
import type { PublicUser } from '../types/api';

interface AuthContextValue {
  user: PublicUser | null;
  token: string | null;
  isInitializing: boolean;
  isAuthenticated: boolean;
  login: (input: { email: string; password: string }) => Promise<PublicUser>;
  signup: (input: {
    email: string;
    password: string;
    username?: string;
    displayName?: string;
  }) => Promise<PublicUser>;
  logout: () => void;
  refreshUser: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [token, setToken] = useState<string | null>(() =>
    localStorage.getItem(AUTH_TOKEN_STORAGE_KEY)
  );
  const [user, setUser] = useState<PublicUser | null>(null);
  const [isInitializing, setIsInitializing] = useState<boolean>(() =>
    Boolean(localStorage.getItem(AUTH_TOKEN_STORAGE_KEY))
  );

  const logout = useCallback(() => {
    localStorage.removeItem(AUTH_TOKEN_STORAGE_KEY);
    setToken(null);
    setUser(null);
  }, []);

  const refreshUser = useCallback(async () => {
    const storedToken = localStorage.getItem(AUTH_TOKEN_STORAGE_KEY);
    if (!storedToken) {
      setUser(null);
      setIsInitializing(false);
      return;
    }

    try {
      const profile = await fetchCurrentUser();
      setUser(profile);
      setToken(storedToken);
    } catch {
      logout();
    } finally {
      setIsInitializing(false);
    }
  }, [logout]);

  useEffect(() => {
    void refreshUser();
  }, [refreshUser]);

  const login = useCallback(async (input: { email: string; password: string }) => {
    const result = await loginAccount(input);
    localStorage.setItem(AUTH_TOKEN_STORAGE_KEY, result.token);
    setToken(result.token);
    setUser(result.user);
    return result.user;
  }, []);

  const signup = useCallback(
    async (input: {
      email: string;
      password: string;
      username?: string;
      displayName?: string;
    }) => {
      const result = await signupAccount(input);
      localStorage.setItem(AUTH_TOKEN_STORAGE_KEY, result.token);
      setToken(result.token);
      setUser(result.user);
      return result.user;
    },
    []
  );

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      token,
      isInitializing,
      isAuthenticated: Boolean(user && token),
      login,
      signup,
      logout,
      refreshUser,
    }),
    [user, token, isInitializing, login, signup, logout, refreshUser]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
