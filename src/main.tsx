import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './index.css';
import { initGlobalHaptics } from './services/haptics';
import { enableTvNavigation } from './services/tvNavigation';

initGlobalHaptics();
enableTvNavigation();

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);

