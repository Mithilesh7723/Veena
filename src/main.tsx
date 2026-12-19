import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './index.css';
import { initGlobalHaptics } from './services/haptics';
import { enableTvNavigation } from './services/tvNavigation';

// Upgrade cleanup. The offline music library uses separate storage.
try {
  localStorage.removeItem('veena_karaoke_ai_pref');
  localStorage.removeItem('veena_karaoke_ai_cached');
  indexedDB.deleteDatabase('veena_karaoke_ai_db');
} catch { /* Storage can be disabled in private browsing. */ }

initGlobalHaptics();
enableTvNavigation();

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);

