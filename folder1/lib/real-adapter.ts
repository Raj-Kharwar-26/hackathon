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
    const txs: any[] = [];
    let assessment: Application['assessment'] = null;
    let screeningOutcome: string | undefined;
    if (current && grant) {
      let offset = 0;
      while (true) {
        const batch = await request<{items: any[]; total: number}>(`applications/${current.id}/transactions?offset=${offset}&limit=1000`, {baseUrl: realApiBase});
        txs.push(...batch.items); offset += batch.items.length;
        if (offset >= batch.total || !batch.items.length) break;
      }
      const reports = await request<{items: any[]}>(`applications/${current.id}/reports?kind=readiness`, {baseUrl: realApiBase});
      const result = reports.items.find(r => !r.stale)?.result;
      if (current.state === 'SCREENED') {
        const screens = await request<{items: {stale: boolean; result:{outcome:string}}[]}>(
          `applications/${current.id}/reports?kind=screening`, {baseUrl: realApiBase});
        screeningOutcome = screens.items.find(item => !item.stale)?.result.outcome;
      }
      if (result) {
        const m = result.metrics;
        const score = result.platform_readiness?.score ?? null;
        assessment = {proposedEmi: result.proposed_emi_paise, score, band: score === null ? 'More information needed' : score >= 75 ? 'Stronger readiness' : score >= 45 ? 'Needs review' : 'Limited readiness',
          months: result.months.map((m: any) => ({month:m.month,inflow:m.inflow_paise,outflow:m.outflow_paise,surplus:m.surplus_paise})),
          coverage:Number(m.coverage), volatility:Number(m.inflow_cv ?? 0), medianSurplus:m.median_surplus_paise,
          positiveRatio:Number(m.positive_month_ratio ?? 0), reasons:[...result.reasons, result.disclaimer]};
      }
    }
    const intake = current?.intake;
    const application: Application = {
      id: current?.id ?? '',
      version: current?.version,
      state: current?.state === 'APPLICATION_COMPLETED' ? 'APPLICATION_COMPLETED' : current?.data_confirmed ? 'ANALYZED' : 'DRAFT',
      intake: {
        debts: intake?.debts ?? [], annualRate: Number(intake?.annual_rate ?? 16), firstEmi: intake?.first_emi_date,
        amount: intake?.amount_paise ?? 0,
        purpose: intake?.purpose ?? '',
        business: intake?.business_type ?? '',
        tenure: intake?.tenure_months ?? 0,
        obligations: intake?.obligations_paise ?? 0,
      },
      confirmed: Boolean(intake?.purpose),
      dataConfirmed: Boolean(current?.data_confirmed),
      consent: grant ? { active: true, grantedAt: current.created_at, expiresAt: grant.expires_at } : null,
      transactions: txs.map(r => ({id:r.id,date:r.date,direction:r.direction,amount:r.amount_paise,category:r.category})),
      assessment,
      screeningOutcome,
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
    const amountPaise = Math.round(rawAmt);
    const rawObl = Number(body.obligations || 0);
    const obligationsPaise = Math.round(rawObl);
    const current = await request<RealAppDto>(`applications/${appId}`, {baseUrl: realApiBase});
    const prior = current.intake;
    const feePaise = prior?.amount_paise === amountPaise ? prior.fee_paise : Math.round(amountPaise * 0.02);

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
          annual_rate: prior?.annual_rate ?? '16.000000',
          first_emi_date: prior?.first_emi_date ?? nextMonth,
          obligations_paise: obligationsPaise, debts: body.debts ?? prior?.debts ?? [],
          fee_paise: feePaise,
          fee_mode: prior?.fee_mode ?? 'deducted',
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
        notice_version: 'v2',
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
