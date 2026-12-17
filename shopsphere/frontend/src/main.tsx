import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClientProvider } from '@tanstack/react-query';
import { MotionConfig } from 'motion/react';
import { Toaster } from 'sonner';
import { App } from './App';
import { onUnauthorized } from './lib/api';
import { keys, queryClient } from './lib/query';
import './styles.css';

// A 401 from any call means the session ended (expired or revoked): drop the cached identity.
onUnauthorized(() => {
  const current = queryClient.getQueryData<{ user: unknown }>(keys.session);
  if (current?.user) void queryClient.invalidateQueries({ queryKey: keys.session });
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <MotionConfig reducedMotion="user">
        <App />
        <Toaster
          position="bottom-center"
          toastOptions={{
            style: {
              background: '#1c1917',
              color: '#faf9f7',
              border: 'none',
              borderRadius: '14px',
              fontFamily: 'var(--font-sans)',
            },
          }}
        />
      </MotionConfig>
    </QueryClientProvider>
  </StrictMode>,
);
