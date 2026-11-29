export type Locale = 'en' | 'hi';
export type Stage = 'DRAFT' | 'CONSENTED' | 'ANALYZED' | 'DOCUMENTS_VERIFIED' | 'OFFERS_READY' | 'APPLICATION_COMPLETED' | 'APPROVED' | 'DECLINED' | 'REVIEW_REQUIRED' | 'ACCEPTED' | 'DISBURSED_SIMULATED' | 'CANCELLED';
export interface Debt { kind: 'formal'|'supplier'|'family'|'other'; amount_paise: number; frequency: 'daily'|'weekly'|'monthly'; due_date: string|null; transaction_id: string|null }
export interface Intake { debts?: Debt[]; annualRate?: number; firstEmi?: string; amount: number; purpose: string; business: string; tenure: number; obligations: number; }
export interface Transaction { id: string; date: string; direction: 'CREDIT' | 'DEBIT'; amount: number; category: string; }
export interface Month { month: string; inflow: number; outflow: number; surplus: number; }
export interface Assessment { proposedEmi?: number; score: number | null; band: string; months: Month[]; coverage: number; volatility: number; medianSurplus: number; positiveRatio: number; reasons: string[]; }
export interface Installment { month: number; date: string; payment: number; principal: number; interest: number; balance: number; }
export interface Offer { id: string; lender: string; rate: number; feeRate: number; feeMode: 'separate' | 'deducted'; emi: number; fee: number; net: number; interest: number; total: number; schedule: Installment[]; }
export interface DemoDocument { type: 'identity' | 'business'; name: string; business: string; confidence: number; verified: boolean; source: string; }
export interface Audit { event: string; at: string; }
export interface Application { screeningOutcome?: string; id: string; version?: number; state: Stage; intake: Intake; confirmed: boolean; dataConfirmed?: boolean; consent: { active: boolean; grantedAt: string; expiresAt: string } | null; transactions: Transaction[]; assessment: Assessment | null; documents: DemoDocument[]; offers: Offer[]; selectedOffer: string | null; decision: { status: string; code: string; reason: string } | null; loanRef: string | null; audit: Audit[]; }
export interface Session { mode: 'demo' | 'real'; name: string; email?: string; csrf: string; application: Application; }
