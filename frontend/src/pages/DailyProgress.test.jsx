import { renderPage } from '../test';
import React from 'react';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import DailyProgress from './DailyProgress';
import App from '../App';
import authApi from '../api/authApi';
import { mockApiScenario } from '../test/mocks/mockApiScenario';
import { AuthProvider } from '../components/AuthContext';
import { ModalProvider } from '../components/ModalContext';
import { ThemeProvider } from '../components/ThemeContext';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

vi.mock('../api/authApi');

function renderWithProviders(ui, { role: _role = 'admin', initialUrl = '/daily-progress' } = {}) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } }
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <ModalProvider>
          <AuthProvider>
            <MemoryRouter initialEntries={[initialUrl]}>
              {ui}
            </MemoryRouter>
          </AuthProvider>
        </ModalProvider>
      </ThemeProvider>
    </QueryClientProvider>
  );
}

describe('DailyProgress Page Contract', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders authorized direct mount via App with correct heading and controls', async () => {
    mockApiScenario(authApi, { scenario: 'populated', role: 'je' });

    window.history.pushState({}, 'Daily Progress', '/daily-progress');
    render(<App />);

    await waitFor(() => {
      expect(screen.getByRole('heading', { level: 1, name: /Daily Work Progress/i })).toBeInTheDocument();
    });

    expect(screen.getByText(/Site Operations · Daily Tracking Console/i)).toBeInTheDocument();
  });

  it('renders loading indicators when API calls are in progress', async () => {
    mockApiScenario(authApi, { scenario: 'loading', role: 'admin' });

    const { container } = renderWithProviders(<DailyProgress />, { initialUrl: '/daily-progress?tab=directory' });
    expect(container.querySelectorAll('.animate-pulse').length).toBeGreaterThanOrEqual(1);
  });

  it('renders empty state guidance when no daily reports exist', async () => {
    mockApiScenario(authApi, { scenario: 'empty', role: 'admin' });

    renderWithProviders(<DailyProgress />);

    await waitFor(() => {
      expect(screen.getByRole('heading', { level: 1, name: /Daily Work Progress/i })).toBeInTheDocument();
    });

    expect(await screen.findByText(/No reports logged from JEs yet/i)).toBeInTheDocument();
  });

  it('renders error state feedback when API encounters failure', async () => {
    mockApiScenario(authApi, { scenario: 'apiError', errorMessage: 'Progress server unavailable', role: 'admin' });

    renderWithProviders(<DailyProgress />);

    expect(await screen.findByText(/Progress server unavailable/i)).toBeInTheDocument();
  });

  it('renders populated content and interactive controls', async () => {
    mockApiScenario(authApi, { scenario: 'populated', role: 'admin' });

    renderWithProviders(<DailyProgress />);

    await waitFor(() => {
      expect(screen.getByRole('heading', { level: 1, name: /Daily Work Progress/i })).toBeInTheDocument();
    });

    const leaderboardBtn = screen.getByTitle(/View Leaderboards & Field Rankings/i);
    expect(leaderboardBtn).toBeInTheDocument();
    await userEvent.click(leaderboardBtn);
  });

  it('redirects unauthorized accounts role away to /dashboard', async () => {
    mockApiScenario(authApi, { scenario: 'populated', role: 'accounts' });

    window.history.pushState({}, 'Daily Progress', '/daily-progress');
    render(<App />);

    await waitFor(() => {
      expect(screen.queryByRole('heading', { level: 1, name: /Daily Work Progress/i })).not.toBeInTheDocument();
      expect(window.location.pathname).toBe('/dashboard');
    });
  });
});

describe('DailyProgress URL State Hydration & Canonical Writes', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockApiScenario(authApi, { scenario: 'populated', role: 'admin' });
  });

  it('visibly hydrates tab and search_wo input from deep link', async () => {
    renderPage(<DailyProgress />, {
      role: 'admin',
      initialUrl: '/daily-progress?tab=directory&search_wo=WO-101'
    });

    await waitFor(() => {
      expect(screen.getByRole('heading', { level: 1, name: /Daily Work Progress/i })).toBeInTheDocument();
    });

    // Check directory tab button has active styling
    const directoryBtn = screen.getByRole('button', { name: /Projects Directory/i });
    expect(directoryBtn.className).toContain('bg-white');

    // Check search_wo input has hydrated value
    const searchInput = screen.getByPlaceholderText(/Search Work Order Number/i);
    expect(searchInput).toHaveValue('WO-101');
  });

  it('interactively writes canonical tab parameter to URL on tab switch', async () => {
    const { readLocation } = renderPage(<DailyProgress />, {
      role: 'admin',
      initialUrl: '/daily-progress?tab=directory'
    });

    await waitFor(() => {
      expect(screen.getByRole('heading', { level: 1, name: /Daily Work Progress/i })).toBeInTheDocument();
    });

    const overviewBtn = screen.getByRole('button', { name: /Overview Dashboard/i });
    await userEvent.click(overviewBtn);

    await waitFor(() => {
      const loc = readLocation();
      expect(loc).not.toContain('tab=directory');
    });
  });

  it('renders subcontractor tab before WO ledger branch and keeps ledger-only queries inactive', async () => {
    const requestedUrls = [];
    mockApiScenario(authApi, {
      scenario: 'populated',
      role: 'je',
      overrides: {
        '/daily-progress/subcontractor/entry': (url) => {
          requestedUrls.push(url);
          return {
            success: true,
            entry: {
              work_order_no: 'WO-101',
              work_date: '2026-12-10',
              project_status: 'Running',
              has_active_break: false,
              cost_estimate: { estimate_id: 'ce-1', estimate_revision: 1, estimate_status: 'Final Approved' },
              latest_cost_estimate: { estimate_id: 'ce-1', estimate_revision: 1, estimate_status: 'Final Approved' },
              can_write_scope: true,
              can_write: true,
              unavailable_reason: null,
              unavailable_items: [],
              rows: []
            }
          };
        }
      }
    });

    const originalGet = authApi.get;
    authApi.get = vi.fn((url, config) => {
      requestedUrls.push({ url, params: config?.params });
      return originalGet(url, config);
    });

    renderPage(<DailyProgress />, {
      role: 'je',
      initialUrl: '/daily-progress?tab=subcontractor&wo=WO-101'
    });

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Subcontractor Daily Work/i })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /Daily Entry/i })).toBeInTheDocument();
    });

    // Must not render the Work Order Daily Report ledger sheet branch
    expect(screen.queryByText(/Daily Work Progress Entry Sheet/i)).not.toBeInTheDocument();

    // Ledger-only queries (scoped by work_order_no on /daily-progress and /activity-breaks) must stay inactive
    const ledgerReportCall = requestedUrls.find(
      (req) => typeof req === 'object' && req.url === '/daily-progress' && req.params?.work_order_no === 'WO-101'
    );
    const ledgerBreakCall = requestedUrls.find(
      (req) => typeof req === 'object' && req.url === '/activity-breaks' && req.params?.work_order_no === 'WO-101'
    );
    expect(ledgerReportCall).toBeUndefined();
    expect(ledgerBreakCall).toBeUndefined();
  });

  it.each(['Projects Directory', 'Overview Dashboard'])('opens %s from Subcontractor Daily Work without reopening the ledger', async (tab) => {
    const { readLocation } = renderPage(<DailyProgress />, {
      role: 'zo',
      initialUrl: '/daily-progress?tab=subcontractor&wo=WO-101'
    });

    await userEvent.click(await screen.findByRole('button', { name: tab }));

    expect(readLocation()).not.toContain('wo=');
    expect(screen.getByRole('button', { name: tab })).toHaveClass('bg-white');
    expect(screen.queryByText(/Daily Work Progress Entry Sheet/i)).not.toBeInTheDocument();
  });

  it('offers quick jump from open WO ledger into Subcontractor Daily Work carrying wo', async () => {
    const { readLocation } = renderPage(<DailyProgress />, {
      role: 'zo',
      initialUrl: '/daily-progress?wo=WO-101'
    });

    await waitFor(() => {
      expect(screen.getByText(/Daily Work Progress Entry Sheet/i)).toBeInTheDocument();
    });

    const jumpBtn = screen.getByRole('button', { name: /Subcontractor Daily Work/i });
    await userEvent.click(jumpBtn);

    await waitFor(() => {
      const loc = readLocation();
      expect(loc).toContain('tab=subcontractor');
      expect(loc).toContain('wo=WO-101');
      expect(screen.queryByText(/Daily Work Progress Entry Sheet/i)).not.toBeInTheDocument();
    });
  });
});
