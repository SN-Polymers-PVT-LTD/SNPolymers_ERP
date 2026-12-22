import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { screen, fireEvent, waitFor } from '@testing-library/react';
import EstimateForm from './EstimateForm';
import {
  renderPage,
  describePageContract,
  mockApiScenario
} from '../test';
import authApi from '../api/authApi';

vi.mock('../api/authApi', () => ({
  default: {
    get: vi.fn(),
    post: vi.fn(),
    put: vi.fn(),
    patch: vi.fn(),
    delete: vi.fn(),
    interceptors: { response: { use: vi.fn() } }
  }
}));

// 1. Layer 1 & 2 Page Contract Proof
describePageContract(EstimateForm, {
  name: 'EstimateForm',
  route: '/estimates/new',
  allowedRoles: ['staff', 'admin', 'je', 'zo', 'ho', 'accounts'],
  headingMatch: /New Cost Estimate/i
});

// 2. Layer 3 & Domain Interactions Proof
describe('EstimateForm Page Domain & URL Contract', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockApiScenario(authApi, { scenario: 'populated' });
  });

  it('renders estimate creation form with work order select dropdown', async () => {
    renderPage(<EstimateForm />, {
      initialUrl: '/estimates/new',
      role: 'admin'
    });

    expect(await screen.findByText(/New Cost Estimate/i)).toBeInTheDocument();
    expect(screen.getByText(/Estimate Header/i)).toBeInTheDocument();
    expect(screen.getByText(/Select Work Order/i)).toBeInTheDocument();
  });
});

describe('Cost Estimate material catalog cache', () => {
  afterEach(() => {
    localStorage.removeItem('catalog_version');
    localStorage.removeItem('catalog_data');
  });

  it('refreshes a legacy catalog and exposes main, sub and material choices', async () => {
    localStorage.setItem('catalog_version', '123');
    localStorage.setItem('catalog_data', JSON.stringify({ categories: [], purchaseSources: [] }));

    const catalog = {
      success: true,
      version: 123,
      categories: [{
        name: 'Pipes',
        subHeads: [{
          name: 'PVC Pipes',
          materials: [{ id: 'pipe-1', name: 'PVC Pipe 110 mm', unit: 'Mtr' }]
        }]
      }],
      purchaseSources: []
    };

    renderPage(<EstimateForm />, {
      initialUrl: '/estimates/new',
      role: 'admin',
      overrides: {
        '/master-data/version': { success: true, version: 123 },
        '/master-data/catalog': catalog,
        '/estimates/init': { success: true, availableWorkOrders: [] }
      }
    });

    await waitFor(() => expect(localStorage.getItem('catalog_version')).toBe('v2:123'));
    expect(JSON.parse(localStorage.getItem('catalog_data'))).toEqual(catalog);

    fireEvent.click(screen.getByRole('button', { name: 'Add Item' }));
    const mainHead = await screen.findByRole('option', { name: 'Pipes' });
    fireEvent.change(mainHead.closest('select'), { target: { value: 'Pipes' } });
    const subHead = await screen.findByRole('option', { name: 'PVC Pipes' });
    fireEvent.change(subHead.closest('select'), { target: { value: 'PVC Pipes' } });
    expect(await screen.findByRole('option', { name: 'PVC Pipe 110 mm' })).toBeInTheDocument();
  });
});
