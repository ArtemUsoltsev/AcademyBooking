import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { RouterProvider } from 'react-router/dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import sprite from '../../design/icons.svg?raw';
import '../../design/tokens.css';
import '../../design/components.css';
import './app.css';
import { ApiError } from './api/client';
import { router } from './app/routes';
import { FeedbackHost } from './ui/feedback';

// Спрайт іконок вбудовується в сторінку один раз: <svg><use href="#i-calendar"/></svg>
document.body.insertAdjacentHTML('afterbegin', sprite);

const queryClient = new QueryClient({
  defaultOptions: {
    // без мережі запит має одразу впасти з поясненням, а не чекати в черзі й спрацювати згодом, коли людина вже передумала
    mutations: { networkMode: 'always' },
    queries: {
      networkMode: 'always',
      staleTime: 15_000,
      retry: (n, e) => !(e instanceof ApiError && e.status > 0 && e.status < 500) && n < 2,
    },
  },
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
      <FeedbackHost />
    </QueryClientProvider>
  </StrictMode>,
);
