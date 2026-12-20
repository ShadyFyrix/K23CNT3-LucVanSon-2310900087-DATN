import {StrictMode} from 'react';
import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';

// A tab opened before deployment can still request the previous result chunk.
window.addEventListener('vite:preloadError', () => {
  if (!/^\/exam\/result\/?$/.test(window.location.pathname)) return;
  const key = 'examguard:result-reload';
  try {
    if (Date.now() - Number(sessionStorage.getItem(key)) < 60000) return;
    sessionStorage.setItem(key, String(Date.now()));
  } catch {
    return;
  }
  window.location.reload();
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
