import { colors } from '@sumu/ui';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { ApiError } from '@sumu/contracts';
import { App } from './App.tsx';
import './styles.css';

for (const [name, value] of Object.entries(colors)) {
  document.documentElement.style.setProperty(`--${name}`, value);
}

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 5_000,
      // الرفض جواب نهائي، وانقطاع الشبكة يستاهل محاولتين.
      retry: (failures, error) => !(error instanceof ApiError) && failures < 2,
    },
  },
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <App />
    </QueryClientProvider>
  </StrictMode>,
);
