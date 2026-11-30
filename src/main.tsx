import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles/tokens.css';
import { App } from './app/App';
import { initMcpBridge } from './app/mcpBridge';
import { useStore } from './store/store';
import { initPersistence, useFloorPlans } from './store/floorPlans';

// Test/debug hook used by the Playwright suite.
Object.assign(window, { __store: useStore, __floorPlans: useFloorPlans });

initMcpBridge();
void initPersistence();
// Offline cache for the browser build only; the desktop app (Tauri) already serves every file locally.
if (import.meta.env.PROD && 'serviceWorker' in navigator && !('__TAURI_INTERNALS__' in window)) {
  window.addEventListener('load', () => { void navigator.serviceWorker.register('/sw.js', { scope: '/' }); });
}
createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
