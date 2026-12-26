import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { Layout } from './components/Layout';
import { ProtectedRoute } from './components/ProtectedRoute';
import { AuthProvider } from './context/AuthContext';
import { AskMatchPage } from './pages/AskMatchPage';
import { AuthPage } from './pages/AuthPage';
import { FanChatPage } from './pages/FanChatPage';
import { HomePage } from './pages/HomePage';
import { LeaderboardPage } from './pages/LeaderboardPage';
import { LiveMatchPage } from './pages/LiveMatchPage';
import { PredictionsPage } from './pages/PredictionsPage';
import { ProfilePage } from './pages/ProfilePage';

export function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <Layout>
          <Routes>
            <Route path="/" element={<HomePage />} />
            <Route path="/live" element={<Navigate to="/matches/demo" replace />} />
            <Route path="/matches/:id" element={<LiveMatchPage />} />
            <Route path="/predictions" element={<Navigate to="/matches/demo/predictions" replace />} />
            <Route path="/matches/:id/predictions" element={<PredictionsPage />} />
            <Route path="/leaderboard" element={<Navigate to="/matches/demo/leaderboard" replace />} />
            <Route path="/matches/:id/leaderboard" element={<LeaderboardPage />} />
            <Route path="/chat" element={<Navigate to="/matches/demo/chat" replace />} />
            <Route path="/matches/:id/chat" element={<FanChatPage />} />
            <Route path="/ask" element={<Navigate to="/matches/demo/ask" replace />} />
            <Route path="/matches/:id/ask" element={<AskMatchPage />} />
            <Route path="/login" element={<AuthPage mode="login" />} />
            <Route path="/signup" element={<AuthPage mode="signup" />} />
            <Route
              path="/profile"
              element={
                <ProtectedRoute>
                  <ProfilePage />
                </ProtectedRoute>
              }
            />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Layout>
      </BrowserRouter>
    </AuthProvider>
  );
}

export default App;
