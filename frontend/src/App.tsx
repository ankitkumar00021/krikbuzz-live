import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { FoundationStatusPage } from './pages/FoundationStatusPage';

export function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<FoundationStatusPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  );
}

export default App;
