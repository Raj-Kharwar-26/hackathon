import { request } from './api';
import { realApiBase } from './real-api';

export interface OptimizationResult {
  current: {
    amount_paise: number;
    tenure_months: number;
    emi_paise: number;
    obligations_paise: number;
    monthly_surplus_paise: number;
    coverage: string;
    approval_probability: number;
    status: 'EXCELLENT' | 'SATISFACTORY' | 'VULNERABLE';
  };
  target_coverage: number;
  max_safe_emi_paise: number;
  recommendations: Array<{
    key: string;
    title: string;
    title_hi: string;
    amount_paise: number;
    tenure_months: number;
    emi_paise: number;
    expected_coverage: string;
    approval_probability: number;
    badge: string;
    badge_hi: string;
    rationale: string;
    rationale_hi: string;
  }>;
}

export interface LenderMatch {
  id: string;
  name: string;
  name_hi: string;
  logo_tone: string;
  match_score: number;
  tier: 'HIGH_MATCH' | 'MODERATE_MATCH' | 'LOW_MATCH';
  annual_rate: string;
  features: string[];
  features_hi: string[];
  status_label: string;
  status_label_hi: string;
  notes: string[];
  notes_hi: string[];
}

export interface LenderMatchesResult {
  lenders: LenderMatch[];
  recommended_lender_id: string;
  top_match_score: number;
}

export interface DailySweepSimulation {
  status: string;
  total_loan_paise: number;
  sweep_percentage: number;
  estimated_days_to_pay: number;
  estimated_months: number;
  zero_bounce_guaranteed: boolean;
  bounce_probability: string;
  default_risk_reduction: string;
  daily_sample: Array<{
    day: number;
    date: string;
    daily_sales_paise: number;
    daily_deduction_paise: number;
    remaining_balance_paise: number;
  }>;
  advantages: string[];
  advantages_hi: string[];
}

export function computeLocalOptimization(
  amountPaise: number,
  tenureMonths: number,
  obligationsPaise: number,
  monthlySurplusPaise: number = 2500000,
  annualRate: number = 16.0
): OptimizationResult {
  const r = (annualRate / 100) / 12;
  const n = tenureMonths;
  const P = amountPaise;

  const emiPaise = r === 0
    ? Math.round(P / n)
    : Math.round((P * r * Math.pow(1 + r, n)) / (Math.pow(1 + r, n) - 1));

  const totalDebtService = obligationsPaise + emiPaise;
  const coverage = totalDebtService > 0 ? monthlySurplusPaise / totalDebtService : 0;

  const targetCoverage = 1.5;
  const maxDebtService = Math.round(monthlySurplusPaise / targetCoverage);
  const safeEmi = Math.max(0, maxDebtService - obligationsPaise);

  let safePrincipal = 0;
  if (safeEmi > 0) {
    if (r === 0) {
      safePrincipal = safeEmi * n;
    } else {
      safePrincipal = Math.round(safeEmi * (Math.pow(1 + r, n) - 1) / (r * Math.pow(1 + r, n)));
    }
    safePrincipal = Math.min(P, Math.max(100000, safePrincipal));
  }

  let extendedTenure = n;
  if (safeEmi > 0 && r > 0) {
    const rateCost = Math.round(P * r);
    if (safeEmi > rateCost) {
      const ratio = safeEmi / (safeEmi - P * r);
      if (ratio > 1) {
        extendedTenure = Math.min(60, Math.max(n, Math.ceil(Math.log(ratio) / Math.log(1 + r))));
      }
    } else {
      extendedTenure = 60;
    }
  }

  const isOptimal = coverage >= targetCoverage;
  const approvalProb = isOptimal ? 99 : coverage >= 1.0 ? 85 : Math.min(70, Math.round(coverage * 60));

  const recs: OptimizationResult['recommendations'] = [];

  if (safePrincipal > 0 && safePrincipal < P) {
    const spEmi = r === 0 ? Math.round(safePrincipal / n) : Math.round((safePrincipal * r * Math.pow(1 + r, n)) / (Math.pow(1 + r, n) - 1));
    recs.push({
      key: 'SAFE_PRINCIPAL',
      title: 'Instant Sanction (Safe Principal)',
      title_hi: 'त्वरित स्वीकृति (सुरक्षित मूलधन)',
      amount_paise: safePrincipal,
      tenure_months: n,
      emi_paise: spEmi,
      expected_coverage: (monthlySurplusPaise / (obligationsPaise + spEmi)).toFixed(2),
      approval_probability: 99,
      badge: 'Highest Approval Confidence',
      badge_hi: 'सर्वोच्च स्वीकृति विश्वास',
      rationale: `Fits perfectly inside your debt-service capacity with ${targetCoverage}x surplus coverage.`,
      rationale_hi: `आपके अधिशेष के ${targetCoverage} गुना कवरेज के साथ सुरक्षित रूप से मेल खाता है।`
    });
  }

  if (extendedTenure > n) {
    const extEmi = r === 0 ? Math.round(P / extendedTenure) : Math.round((P * r * Math.pow(1 + r, extendedTenure)) / (Math.pow(1 + r, extendedTenure) - 1));
    recs.push({
      key: 'EXTENDED_RUNWAY',
      title: 'Full Amount with Extended Runway',
      title_hi: 'पूरी राशि लंबी अवधि के साथ',
      amount_paise: P,
      tenure_months: extendedTenure,
      emi_paise: extEmi,
      expected_coverage: (monthlySurplusPaise / (obligationsPaise + extEmi)).toFixed(2),
      approval_probability: 95,
      badge: 'Preserves Requested Capital',
      badge_hi: 'मांगी गई पूरी पूँजी',
      rationale: `Stretching repayment across ${extendedTenure} months lowers your monthly EMI to a safe limit.`,
      rationale_hi: `पुनर्भुगतान को ${extendedTenure} महीनों में बांटने से आपकी मासिक किस्त सुरक्षित सीमा में आ जाती है।`
    });
  }

  if (recs.length === 0) {
    recs.push({
      key: 'CURRENT_OPTIMAL',
      title: 'Pre-Approved with Current Parameters',
      title_hi: 'वर्तमान विवरण के साथ पूर्व-स्वीकृत',
      amount_paise: P,
      tenure_months: n,
      emi_paise: emiPaise,
      expected_coverage: coverage.toFixed(2),
      approval_probability: approvalProb,
      badge: 'Strong Baseline',
      badge_hi: 'मजबूत आधार',
      rationale: 'Your current monthly surplus comfortably covers this proposed installment.',
      rationale_hi: 'आपकी वर्तमान मासिक बचत इस प्रस्तावित किस्त को आसानी से वहन कर सकती है।'
    });
  }

  return {
    current: {
      amount_paise: P,
      tenure_months: n,
      emi_paise: emiPaise,
      obligations_paise: obligationsPaise,
      monthly_surplus_paise: monthlySurplusPaise,
      coverage: coverage.toFixed(2),
      approval_probability: approvalProb,
      status: isOptimal ? 'EXCELLENT' : coverage >= 1.0 ? 'SATISFACTORY' : 'VULNERABLE'
    },
    target_coverage: targetCoverage,
    max_safe_emi_paise: safeEmi,
    recommendations: recs
  };
}

export async function fetchOptimization(appId: string, isReal: boolean, fallbackIntake?: any): Promise<OptimizationResult> {
  if (isReal) {
    try {
      return await request<OptimizationResult>(`applications/${appId}/loan-optimization`, {
        baseUrl: realApiBase,
        credentials: 'include'
      });
    } catch {}
  }
  return computeLocalOptimization(
    fallbackIntake?.amount || 15000000,
    fallbackIntake?.tenure || 12,
    fallbackIntake?.obligations || 250000,
    3500000
  );
}

export async function fetchLenderMatches(appId: string, isReal: boolean, fallbackIntake?: any): Promise<LenderMatchesResult> {
  if (isReal) {
    try {
      return await request<LenderMatchesResult>(`applications/${appId}/lender-matches`, {
        baseUrl: realApiBase,
        credentials: 'include'
      });
    } catch {}
  }

  const P = fallbackIntake?.amount || 15000000;
  return {
    lenders: [
      {
        id: 'paytm_credit',
        name: 'Paytm Merchant Credit',
        name_hi: 'पेटीएम मर्चेंट क्रेडिट',
        logo_tone: 'blue',
        match_score: 98,
        tier: 'HIGH_MATCH',
        annual_rate: '14.5',
        features: ['Daily UPI sweep option', 'Zero prepayment charges', 'Instant disbursal'],
        features_hi: ['दैनिक यूपीआई कटौती सुविधा', 'शून्य पूर्व-भुगतान शुल्क', 'त्वरित वितरण'],
        status_label: 'Pre-Approved',
        status_label_hi: 'पूर्व-स्वीकृत',
        notes: ['Excellent UPI transaction velocity matching preferred Kirana profile.'],
        notes_hi: ['किराना प्रोफाइल के अनुकूल उत्कृष्ट यूपीआई लेनदेन गति।']
      },
      {
        id: 'muthoot_kirana',
        name: 'Muthoot Quick Kirana',
        name_hi: 'मुथूट क्विक किराना',
        logo_tone: 'amber',
        match_score: 95,
        tier: 'HIGH_MATCH',
        annual_rate: '15.8',
        features: ['High approval tolerance', 'Minimal documentation', 'Same-day sanction'],
        features_hi: ['उच्चतम स्वीकृति संभावना', 'न्यूनतम दस्तावेज़ीकरण', 'उसी दिन मंज़ूरी'],
        status_label: 'Pre-Approved',
        status_label_hi: 'पूर्व-स्वीकृत',
        notes: ['Fits within fast-track collateral-free lending window.'],
        notes_hi: ['बिना जमानत के त्वरित ऋण श्रेणी में पूरी तरह उपयुक्त।']
      },
      {
        id: 'clix_capital',
        name: 'Clix Capital Retail',
        name_hi: 'क्लिक्स कैपिटल रिटेल',
        logo_tone: 'cyan',
        match_score: 92,
        tier: 'HIGH_MATCH',
        annual_rate: '14.8',
        features: ['Flexible tenure up to 36 months', 'Working capital support', 'Paperless processing'],
        features_hi: ['36 महीने तक की लचीली अवधि', 'कार्यशील पूँजी सहायता', 'कागज़ रहित प्रक्रिया'],
        status_label: 'Eligible',
        status_label_hi: 'पात्र',
        notes: ['Eligible under retail working capital lending scheme.'],
        notes_hi: ['खुदरा कार्यशील पूँजी ऋण योजना के तहत पात्र।']
      },
      {
        id: 'dmi_finance',
        name: 'DMI MSME Growth Loan',
        name_hi: 'डीएमआई एमएसएमई ग्रोथ लोन',
        logo_tone: 'green',
        match_score: P > 10000000 ? 94 : 72,
        tier: P > 10000000 ? 'HIGH_MATCH' : 'MODERATE_MATCH',
        annual_rate: '13.2',
        features: ['Lowest APR in segment', 'Higher ticket size', 'Dedicated account manager'],
        features_hi: ['न्यूनतम ब्याज दर', 'बड़ी ऋण राशि', 'समर्पित खाता प्रबंधक'],
        status_label: P > 10000000 ? 'Pre-Approved' : 'Review Needed',
        status_label_hi: P > 10000000 ? 'पूर्व-स्वीकृत' : 'समीक्षा आवश्यक',
        notes: P > 10000000 ? ['Eligible for prime interest rate bracket.'] : ['Prefers ticket sizes of ₹10 Lakhs and above.'],
        notes_hi: P > 10000000 ? ['सर्वश्रेष्ठ ब्याज दर श्रेणी के लिए पात्र।'] : ['₹10 लाख या उससे अधिक की ऋण राशि प्राथमिकता।']
      }
    ],
    recommended_lender_id: 'paytm_credit',
    top_match_score: 98
  };
}
