import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClientProvider } from '@tanstack/react-query';
import { MotionConfig } from 'motion/react';
import { Toaster } from 'sonner';
import { App } from './App';
import { queryClient } from './services/query-client';
import './styles/globals.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <MotionConfig reducedMotion="user">
        <App />
        <Toaster
          theme="dark"
          position="bottom-right"
          closeButton
          toastOptions={{
            style: {
              background: '#162231',
              border: '1px solid #31435A',
              color: '#F1F5F9',
              fontFamily: 'var(--font-sans)',
            },
          }}
        />
      </MotionConfig>
    </QueryClientProvider>
  </StrictMode>,
);
