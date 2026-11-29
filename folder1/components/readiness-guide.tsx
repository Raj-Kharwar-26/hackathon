'use client';

import { useEffect, useState } from 'react';
import { useWorkspace } from './context';
import { Button, money } from './ui';
import { calculateOffer } from '@/lib/finance';
import { request } from '@/lib/api';
import { realApiBase } from '@/lib/real-api';
import type { RealAppDto } from '@/lib/real-adapter';

type Screening = {
  outcome: string; policy_label: string; policy_id: string; projection_id: string | null; score?: number;
  findings: {code: string; explanation_en: string; explanation_hi: string; status: string; points?: number; observed: string | number | null; clause: string}[];
  reasons?: string[]; next_steps?: {en: string; hi: string}[];
};

export function MerchantScreening() {
  const { session, locale, t, go } = useWorkspace();
  const app = session.application;
  const [report, setReport] = useState<(Screening & {id: string}) | null>(null);
  const [status, setStatus] = useState('');
  useEffect(() => {
    let active = true;
    setReport(null); setStatus('');
    if (app.id && app.consent?.active) {
      setStatus('loading');
      request<{items: {id: string; stale: boolean; result: Screening}[]}>(`applications/${app.id}/reports?kind=screening`, {baseUrl: realApiBase})
        .then(({items}) => {
          if (!active) return;
          const latest = items.find(r => !r.stale);
          setReport(latest ? {...latest.result, id: latest.id} : null);
          setStatus('');
        })
        .catch(error => { if (active) setStatus(error.message); });
    }
    return () => { active = false; };
  }, [app.id, app.version, app.consent?.active]);
  const outcomes: Record<string,string> = {
    MEETS_CHECKED_CRITERIA: t('Meets the checked criteria','जाँचे गए मानदंड पूरे हुए'),
    CRITERIA_NOT_MET: t('Your current application cannot proceed','आपका वर्तमान आवेदन आगे नहीं बढ़ सकता'),
    MANUAL_REVIEW_REQUIRED: t('Your application is on hold for review','समीक्षा होने तक आपका आवेदन रुका है'),
    MORE_INFORMATION_NEEDED: t('More information needed','और जानकारी चाहिए'),
  };
  return <><section className="panel">
    <h2>{report ? outcomes[report.outcome] : t('Check your loan request','अपना लोन अनुरोध जाँचें')}</h2>
    <p>{t('This check shows whether your business usually has enough money left to pay the loan. You can come back to compare other amounts or repayment periods.', 'इस जाँच से पता चलता है कि क्या कारोबार का खर्च निकालने के बाद आम तौर पर किस्त चुकाने के लिए पर्याप्त पैसे बचते हैं। आप यहाँ लोन की दूसरी राशि या अवधि भी आज़मा सकते हैं।')}</p>
    {status && <p role="status">{status === 'loading' ? t('Loading screening…','जाँच लोड हो रही है…') : status}</p>}
    {!status && !report && <p>{t('First confirm your statement. Then enter your starting balance and check whether your business could make the payments. Your result will appear here.', 'पहले स्टेटमेंट की पुष्टि करें। फिर शुरुआती बैलेंस भरें और देखें कि कारोबार की कमाई से किस्तें चुक पाएँगी या नहीं। परिणाम यहाँ दिखेगा।')}</p>}
    {report && <><p>{report.policy_label}{report.score != null && ` · ${report.score}/100`}</p>
      {report.reasons?.map(reason => <p key={reason}>{reason}</p>)}
      {report.policy_id === 'platform-v1' && <p>{t('75–100 meets the platform criteria. 45–74 requires further review. Below 45 falls short. EMI coverage contributes up to 40 points, sales stability 30, and months with a positive surplus 30.', '75–100 अंक पर मानदंड पूरे होते हैं। 45–74 पर आगे समीक्षा होती है। 45 से कम पर मानदंड पूरे नहीं होते। किस्त कवरेज के 40, बिक्री की स्थिरता के 30 और बचत वाले महीनों के 30 अंक हैं।')}</p>}
      <ul>{report.findings.map(f => <li key={f.code}>{locale === 'hi' ? f.explanation_hi : f.explanation_en} · {f.observed ?? '—'} · {f.points != null ? `${f.points} ${t('points','अंक')}` : f.status} <small>({f.clause})</small></li>)}</ul>
      {!!report.next_steps?.length && <><h3>{t('Next steps','आगे क्या करें')}</h3><ol>{report.next_steps.slice(0,3).map(step => <li key={step.en}>{step[locale]}</li>)}</ol></>}
      {report.projection_id && report.outcome !== 'MEETS_CHECKED_CRITERIA' &&
        <AdjustmentPreview key={report.id} reportId={report.id} outcomes={outcomes}/>}
    </>}
    <p>{t('LoanSaathi checks the selected policy. The lender makes the final decision.', 'LoanSaathi चुनी गई नीति के नियम जाँचता है। अंतिम निर्णय ऋणदाता लेता है।')}</p>
    {app.dataConfirmed && app.consent?.active ? <a className="button secondary" href={`/workspace?screen=decision&application=${encodeURIComponent(app.id)}&locale=${locale}`}>{t('Check my repayment plan','मेरी किस्तों की योजना जाँचें')}</a> : <Button onClick={() => go('cashflow')}>{t('Review cash flow','नकदी प्रवाह देखें')}</Button>}
  </section><ReadinessGuide/></>;
}

function AdjustmentPreview({reportId, outcomes}: {reportId: string; outcomes: Record<string,string>}) {
  const {session, locale, t, refresh, go} = useWorkspace();
  const app = session.application;
  const [amount, setAmount] = useState(String(app.intake.amount / 100));
  const [term, setTerm] = useState(String(app.intake.tenure));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [preview, setPreview] = useState<(Pick<Screening,'outcome'|'score'|'next_steps'> & {
    emi_paise: number; total_cost_paise: number; coverage: string; can_save: boolean;
  }) | null>(null);
  async function saveAdjustment() {
    setBusy(true); setError('');
    try {
      const path = `applications/${app.id}`;
      const current = await request<RealAppDto>(path, {baseUrl: realApiBase});
      await request(`${path}/intake`, {baseUrl: realApiBase, csrf: session.csrf, method:'PATCH',
        body:{expected_version:app.version, confirmed:true, values:{...current.intake,
          amount_paise:Math.round(Number(amount)*100), tenure_months:Number(term)}}});
      await refresh();
      go('cashflow');
    } catch (e) { setError(e instanceof Error ? e.message : t('Could not save the adjustment','बदलाव सहेजा नहीं जा सका')); }
    finally { setBusy(false); }
  }
  return <form className="form-stack" onSubmit={async event => {
    event.preventDefault();
    setBusy(true); setError(''); setPreview(null);
    try {
      setPreview(await request(`applications/${app.id}/screening-preview`, {baseUrl: realApiBase, csrf: session.csrf, method:'POST',
        body:{screening_report_id:reportId, amount_paise:Math.round(Number(amount)*100), tenure_months:Number(term)}}));
    } catch (e) { setError(e instanceof Error ? e.message : t('Preview failed','अनुमान उपलब्ध नहीं है')); }
    finally { setBusy(false); }
  }}>
    <h3>{t('Try a different loan amount or term','दूसरी लोन राशि या अवधि आज़माएँ')}</h3>
    <p>{t('Compare a smaller amount or a longer term using your confirmed interest rate, existing EMIs and statement history. Changes here are a preview.', 'अपनी पुष्ट ब्याज दर, मौजूदा किस्तों और स्टेटमेंट के आधार पर कम राशि या लंबी अवधि आज़माएँ। यहाँ केवल अनुमान दिखेगा।')}</p>
    <label className="field">{t('Loan amount (₹)','लोन राशि (₹)')}<input required disabled={busy} type="number" min="1000" max="5000000" step="0.01" value={amount} onChange={e=>{setAmount(e.target.value); setPreview(null); setError('');}}/></label>
    <label className="field">{t('Term in months','अवधि (महीने)')}<input required disabled={busy} type="number" min="1" max="60" value={term} onChange={e=>{setTerm(e.target.value); setPreview(null); setError('');}}/></label>
    <Button type="submit" disabled={busy}>{busy?t('Checking…','जाँच हो रही है…'):t('Preview screening result','अनुमानित जाँच परिणाम देखें')}</Button>
    {error && <p role="alert">{error}</p>}
    {preview && <div aria-live="polite"><strong>{outcomes[preview.outcome]} {preview.score != null && `· ${preview.score}/100`}</strong>
      <p>{t('Monthly EMI','मासिक किस्त')} {money(preview.emi_paise,locale,2)} · {t('Coverage','कवरेज')} {Number(preview.coverage).toFixed(2)}× · {t('Total repayment including fee','शुल्क सहित कुल भुगतान')} {money(preview.total_cost_paise,locale,2)}</p>
      <ol>{preview.next_steps?.map(step=><li key={step.en}>{step[locale]}</li>)}</ol>
      {preview.can_save && (Number(term) !== app.intake.tenure || Math.round(Number(amount)*100) !== app.intake.amount) && <>
        <p>{t('Saving these terms replaces your requested amount and term. Recalculate cash flow, confirm the new projection and screen again.', 'सहेजने पर आवेदन की राशि और अवधि बदलेंगी। नकदी प्रवाह की गणना करें, नया अनुमान पुष्ट करें और फिर जाँच चलाएँ।')}</p>
        <Button disabled={busy} onClick={()=>void saveAdjustment()}>{t('Save these terms and review cash flow','ये शर्तें सहेजें और नकदी प्रवाह देखें')}</Button>
      </>}
    </div>}
  </form>;
}

export function ReadinessGuide() {
  const { session, locale, t, go } = useWorkspace();
  const { assessment, intake } = session.application;
  const [percent, setPercent] = useState(100);
  if (!assessment) return null;
  const emi = assessment.proposedEmi ?? (session.mode === 'demo' ? calculateOffer(intake, 16, 2).emi : undefined);
  if (emi === undefined) return null;
  const currency = (paise: number) => money(paise, locale, paise % 100 === 0 ? 0 : 2);
  const total = intake.obligations + emi;
  const monthlyCash = assessment.medianSurplus;
  const gap = total - monthlyCash;
  const previewEmi = Math.round(emi * percent / 100);
  const previewGap = intake.obligations + previewEmi - monthlyCash;
  const steps: string[] = [];
  if (assessment.score !== null) {
    if (assessment.coverage < 1.5) {
      if (intake.obligations > 0) steps.push(t(
        `Check that ${currency(intake.obligations)} is what you pay each month on your current loans. If you entered the full balance you owe, replace it with the monthly payment.`,
        `जाँचें कि आप अपने मौजूदा लोन पर हर महीने ${currency(intake.obligations)} ही चुकाते हैं। अगर आपने पूरी बकाया राशि लिखी है, तो उसकी जगह मासिक किस्त भरें।`));
      if (monthlyCash <= intake.obligations) {
        steps.push(t('Even with a smaller new loan, your usual monthly cash would not cover all the payments. Check again when an existing loan is paid off or your statements show more money left after expenses.',
          'नया लोन छोटा करने पर भी खर्च के बाद बचने वाले पैसे सभी किस्तों के लिए कम पड़ेंगे। कोई पुराना लोन चुक जाए या स्टेटमेंट में हर महीने ज़्यादा पैसे बचें, तब दोबारा जाँचें।'));
      } else {
        steps.push(t('Try a smaller loan and see how much money you would have left after paying both EMIs.',
          'कम राशि का लोन आज़माएँ और देखें कि दोनों किस्तें चुकाने के बाद कितने पैसे बचेंगे।'));
      }
    }
    if (assessment.volatility > 0.2) steps.push(t('Review months with unusually high or low sales and verify the deposit categories. Recalculate after recording another complete month.', 'जिन महीनों में बिक्री बहुत अधिक या कम थी, उनकी जमा श्रेणियाँ जाँचें। एक और पूरा महीना दर्ज होने पर फिर गणना करें।'));
    if (assessment.positiveRatio < 0.8 && assessment.months.length) {
      const weakest = assessment.months.reduce((a,b)=>a.surplus<=b.surplus?a:b);
      steps.push(t(`Review ${weakest.month}: receipts were ${currency(weakest.inflow)} and expenses were ${currency(weakest.outflow)}. Check recurring costs in that month before changing the loan amount.`,
        `${weakest.month} की समीक्षा करें: आवक ${currency(weakest.inflow)} और खर्च ${currency(weakest.outflow)} था। लोन राशि बदलने से पहले उस महीने के नियमित खर्च देखें।`));
    }
  }
  return <section className="panel" id="readiness-actions">
    <h3>{t('Can your business cover the new EMI?', 'क्या आपके कारोबार की कमाई से नई किस्त चुक पाएगी?')}</h3>
    {assessment.score !== null && <p>{monthlyCash < 0
      ? t(`In a typical month, your expenses exceed your income by ${currency(-monthlyCash)} before loan payments.`, `आम तौर पर किस्तें चुकाने से पहले ही आपका मासिक खर्च कमाई से ${currency(-monthlyCash)} अधिक है।`)
      : t(`In a typical month, your business has ${currency(monthlyCash)} left after expenses, before paying EMIs.`, `आम तौर पर कारोबार का खर्च निकालने के बाद किस्तें चुकाने के लिए हर महीने ${currency(monthlyCash)} बचते हैं।`)}</p>}
    <dl className="detail-list">
      <div><dt>{t('What you already pay each month', 'अभी आप हर महीने चुकाते हैं')}</dt><dd>{currency(intake.obligations)}</dd></div>
      <div><dt>{t('Monthly payment on the new loan', 'नए लोन की मासिक किस्त')}</dt><dd>{currency(emi)}</dd></div>
      <div><dt>{t('Total you would pay each month', 'हर महीने आपको कुल चुकाना होगा')}</dt><dd>{currency(total)}</dd></div>
    </dl>
    {assessment.score !== null && <p><strong>{gap > 0
      ? t(`You would be short by ${currency(gap)} in a typical month.`, `आम तौर पर हर महीने ${currency(gap)} कम पड़ेंगे।`)
      : gap === 0 ? t('The payments would use all the money left that month.', 'उस महीने बची सारी रकम किस्तों में चली जाएगी।')
      : t(`After both payments, you would have about ${currency(-gap)} left in a typical month.`, `दोनों किस्तें चुकाने के बाद आम तौर पर हर महीने करीब ${currency(-gap)} बचेंगे।`)}</strong></p>}
    {assessment.score !== null && assessment.score < 75 && <details><summary>{t('See how these numbers affect your score', 'देखें कि इन आँकड़ों से आपके अंक कैसे तय हुए')}</summary><ul>
      {assessment.coverage < 1.5 && <li>{t('EMI coverage', 'किस्त कवरेज')} · {assessment.coverage.toFixed(2)}× · {assessment.coverage >= 1 ? 20 : 0}/40 {t('points (full points at 1.5×)', 'अंक (1.5× पर पूरे अंक)')}</li>}
      {assessment.volatility > 0.2 && <li>{t('Sales variation', 'बिक्री में उतार-चढ़ाव')} · {(assessment.volatility*100).toFixed(1)}% · {assessment.volatility <= 0.5 ? 15 : 0}/30 {t('points (full points at 20% or less)', 'अंक (20% या कम पर पूरे अंक)')}</li>}
      {assessment.positiveRatio < 0.8 && <li>{t('Months with positive surplus','बचत वाले महीने')} · {(assessment.positiveRatio*100).toFixed(1)}% · {assessment.positiveRatio >= 0.5 ? 15 : 0}/30 {t('points (full points at 80% or more)', 'अंक (80% या अधिक पर पूरे अंक)')}</li>}
    </ul></details>}
    {!!steps.length && <><h3>{t('Your financial improvement plan', 'आपकी वित्तीय सुधार योजना')}</h3><ol>{steps.map(step => <li key={step}>{step}</li>)}</ol></>}
    {assessment.score !== null && assessment.coverage < 1.5 && monthlyCash > intake.obligations && intake.amount > 100000 && <label className="field">
      <span>{t('Try a smaller loan', 'कम राशि का लोन आज़माएँ')} · {currency(Math.round(intake.amount * percent / 100))}</span>
      <input type="range" min={Math.max(1, Math.ceil(100000 * 100 / intake.amount))} max={100} value={percent} onChange={e => setPercent(Number(e.target.value))}/>
      <small>{t(`At the same rate and term, the new EMI would be ${currency(previewEmi)} a month.`, `उसी ब्याज दर और अवधि पर नई मासिक किस्त ${currency(previewEmi)} होगी।`)}{' '}
        {previewGap > 0 ? t(`You would still be short by ${currency(previewGap)}.`, `फिर भी ${currency(previewGap)} कम पड़ेंगे।`)
          : t(`After all EMIs, you would have ${currency(-previewGap)} left.`, `सभी किस्तें चुकाने के बाद ${currency(-previewGap)} बचेंगे।`)}</small>
    </label>}
    <Button variant="secondary" onClick={() => go('chat')}>{t('Check my loan amount and monthly payments', 'मेरी लोन राशि और मासिक किस्तें जाँचें')}</Button>
  </section>;
}
