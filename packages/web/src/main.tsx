import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { startWs } from './lib/ws';
import { wireStatusStore } from './lib/status-store';
import './index.css';

startWs();
wireStatusStore();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
