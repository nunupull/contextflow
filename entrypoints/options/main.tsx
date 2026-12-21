import React from 'react';
import ReactDOM from 'react-dom/client';
import '@/styles/app.css';
import { ErrorBoundary } from '@/components/ErrorBoundary';
import { App } from './App';

const rootEl = document.getElementById('root');
if (rootEl) {
  ReactDOM.createRoot(rootEl).render(
    <React.StrictMode>
      <ErrorBoundary scope="ContextFlow Options">
        <App />
      </ErrorBoundary>
    </React.StrictMode>,
  );
}
