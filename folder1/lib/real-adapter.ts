import { ApiError, request } from './api';
import { realApiBase } from './real-api';
import type { Application, Session } from './types';





export interface RealUser {
  id: string;
  name?: string;
  email: string;
  locale?: string;
}

export interface RealAppDto {
  id: string;
  state: string;
  version: number;
  data_version?: number;
  intake?: Record<string, any>;
  data_confirmed?: boolean;
  coverage?: { start?: string; end?: string };
  created_at: string;
  updated_at: string;
}

export async function fetchRealSession(): Promise<Session | null> {
  try {
    const auth = await request<{ user: RealUser; csrf_token: string; mode: string }>('auth/me', {
      baseUrl: realApiBase,
      credentials: 'include',
    });
    if (!auth?.user) return null;

    const { items } = await request<{ items: RealAppDto[] }>('applications', { baseUrl: realApiBase });
    const current = items[0];
    const grants = current ? await request<{ items: {active: boolean; expires_at: string}[] }>(
      `applications/${current.id}/consents`, { baseUrl: realApiBase }) : {items: []};
    const grant = grants.items.find(item => item.active);
    const intake = current?.intake;
    const application: Application = {
      id: current?.id ?? '',
      version: current?.version,
      state: current?.data_confirmed ? 'ANALYZED' : 'DRAFT',
      intake: {
        amount: intake?.amount_paise ?? 0,
        purpose: intake?.purpose ?? '',
        business: intake?.business_type ?? '',
        tenure: intake?.tenure_months ?? 0,
        obligations: intake?.obligations_paise ?? 0,
      },
      confirmed: Boolean(intake?.purpose),
      consent: grant ? { active: true, grantedAt: current.created_at, expiresAt: grant.expires_at } : null,
      transactions: [],
      assessment: null,
      documents: [],
      offers: [],
      selectedOffer: null,
      decision: null,
      loanRef: null,
      audit: [],
    };

    return {
      mode: 'real',
      name: auth.user.name || auth.user.email.split('@')[0],
      email: auth.user.email,
      csrf: auth.csrf_token,
      application,
    };
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) return null;
    throw error;
  }
}

export async function mutateReal(
  appId: string,
  action: string,
  body: any,
  csrf: string,
  expectedVersion = 1, method = 'POST'
): Promise<any> {
  if (!appId) {
    const created = await request<RealAppDto>('applications', { baseUrl: realApiBase, method: 'POST', csrf, body: {} });
    appId = created.id;
    expectedVersion = created.version;
  }
  const nextMonth = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);

  if (action === 'intake') {
    const rawAmt = Number(body.amount);
    // If rawAmt < 100000 (e.g. ₹20,000 passed as 20000), convert to paise. If already paise (>= 100000), keep as-is.
    const amountPaise = Math.round(rawAmt);
    const rawObl = Number(body.obligations || 0);
    const obligationsPaise = Math.round(rawObl);
    const feePaise = Math.round(amountPaise * 0.02);

    return request(`applications/${appId}/intake`, {
      baseUrl: realApiBase,
      method: 'PATCH',
      csrf,
      credentials: 'include',
      body: {
        expected_version: expectedVersion,
        confirmed: true,
        values: {
          amount_paise: amountPaise,
          tenure_months: Number(body.tenure || 12),
          annual_rate: '16.000000',
          first_emi_date: nextMonth,
          obligations_paise: obligationsPaise,
          fee_paise: feePaise,
          fee_mode: 'deducted',
          business_type: body.business || 'Retail & Kirana',
          purpose: body.purpose || 'Working capital',
        },
      },
    });
  }

  if (action === 'consents') {
    if (method === 'DELETE' || body?.accepted === false || body?.withdraw) {
      return request(`applications/${appId}/consents`, {
        baseUrl: realApiBase,
        method: 'DELETE',
        csrf,
        credentials: 'include',
      });
    }
    return request(`applications/${appId}/consents`, {
      baseUrl: realApiBase,
      method: 'POST',
      csrf,
      credentials: 'include',
      body: {
        expected_version: expectedVersion,
        notice_version: 'v1',
        accepted: true,
        scopes: [
          'DOCUMENT_PROCESSING',
          'TRANSACTION_ANALYSIS',
          'REPAYMENT_FORECAST',
          'VOICE_PROCESSING',
          'AI_ASSISTANCE',
        ],
      },
    });
  }

  if (action === 'readiness') {
    return request(`applications/${appId}/readiness`, {
      baseUrl: realApiBase, method: 'POST', csrf,
      body: { expected_version: expectedVersion },
    });
  }
  throw new Error('This action is awaiting its real-account API integration.');
}
