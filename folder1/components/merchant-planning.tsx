'use client';
import { useState, type FormEvent } from 'react';
import type { Debt, Intake } from '@/lib/types';
import { request } from '@/lib/api';
import { realApiBase } from '@/lib/real-api';
import { useWorkspace } from './context';
import { Button, money } from './ui';

export function DebtEditor({intake, update, disabled}: {intake:Intake; update:(v:Intake)=>void; disabled:boolean}) {
  const {session,locale,t}=useWorkspace();
  const debts=intake.debts??[];
  const payments=session.application.transactions.filter(row=>row.category==='debt'&&row.direction==='DEBIT');
  function save(items:Debt[]) {
    const total=items.reduce((sum,d)=>sum+Math.round(d.amount_paise*({monthly:12,weekly:52,daily:365}[d.frequency])/12),0);
    update({...intake,debts:items,obligations:total});
  }
  function change(index:number, patch:Partial<Debt>) {
    save(debts.map((d,i)=>i===index?{...d,...patch}:d));
  }
  return <fieldset className="form-stack" disabled={disabled}><legend>{t('Existing repayments','मौजूदा भुगतान')}</legend>
    {debts.map((d,i)=><div className="form-stack" key={i}>
      <label className="field">{t('Borrowing type','उधार का प्रकार')}<select value={d.kind} onChange={e=>change(i,{kind:e.target.value as Debt['kind']})}>
        <option value="formal">{t('Bank or finance company','बैंक या वित्त कंपनी')}</option><option value="supplier">{t('Supplier instalment','सप्लायर की किस्त')}</option><option value="family">{t('Family or friends','परिवार या दोस्त')}</option><option value="other">{t('Other borrowing','अन्य उधार')}</option></select></label>
      <div className="form-row"><label className="field">{t('Payment (₹)','भुगतान (₹)')}<input required type="number" min=".01" step=".01" value={d.amount_paise/100||''} onChange={e=>change(i,{amount_paise:Math.round(Number(e.target.value)*100)})}/></label>
      <label className="field">{t('How often?','कितनी बार?')}<select value={d.frequency} onChange={e=>change(i,{frequency:e.target.value as Debt['frequency']})}><option value="monthly">{t('Monthly','मासिक')}</option><option value="weekly">{t('Weekly','साप्ताहिक')}</option><option value="daily">{t('Daily','दैनिक')}</option></select></label></div>
      <label className="field">{t('Next due date, if known','अगली भुगतान तिथि, यदि ज्ञात हो')}<input type="date" value={d.due_date??''} onChange={e=>change(i,{due_date:e.target.value||null})}/></label>
      {!!payments.length&&<label className="field">{t('Matching statement payment','स्टेटमेंट में संबंधित भुगतान')}<select value={d.transaction_id??''} onChange={e=>change(i,{transaction_id:e.target.value||null})}><option value="">{t('No match selected','कोई मिलान नहीं')}</option>{payments.filter(p=>!debts.some((other,j)=>j!==i&&other.transaction_id===p.id)).map(p=><option key={p.id} value={p.id}>{p.date} · {money(p.amount,locale,2)} · {p.id.slice(-6)}</option>)}</select></label>}
      <Button variant="ghost" onClick={()=>save(debts.filter((_,j)=>j!==i))}>{t('Remove repayment','भुगतान हटाएँ')}</Button>
    </div>)}
    <Button disabled={disabled||debts.length>=50} variant="secondary" onClick={()=>save([...debts,{kind:'formal',frequency:'monthly',amount_paise:debts.length?0:intake.obligations,due_date:null,transaction_id:null}])}>{t('Itemize a repayment','भुगतान का विवरण जोड़ें')}</Button>
    {!!debts.length&&<small>{t('Monthly equivalent','मासिक समकक्ष')} · {money(intake.obligations,locale,2)}</small>}
  </fieldset>;
}

type Day={date:string;closing_balance_paise:number;available_before_emi_paise:number;shortfall_paise:number};
type Preview={emi:number;scenarios:{name:string;low:Day;payments:Day[]}[]};
export function Affordability() {
  const {session,locale,t,go}=useWorkspace(), app=session.application;
  const demo=session.mode==='demo';
  const [result,setResult]=useState<Preview|null>(null), [error,setError]=useState(''), [busy,setBusy]=useState(false), [saved,setSaved]=useState(false);
  async function compare(e:FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form=new FormData(e.currentTarget);
    setBusy(true);setResult(null);setError('');setSaved(false);
    try {
      const body={expected_version:app.version,amount_paise:Math.round(Number(form.get('amount'))*100),tenure_months:Number(form.get('term')),lower_sales_percent:Number(form.get('stress')),starting_balance_paise:Math.round(Number(form.get('balance'))*100),as_of_date:form.get('asOf'),horizon_days:90,obligations_confirmed:true};
      const preview=await request<Preview>(`applications/${app.id}/affordability-preview`,{...(demo?{}:{baseUrl:realApiBase}),csrf:session.csrf,method:'POST',body});
      setResult(preview);
      if(!demo&&body.amount_paise===app.intake.amount&&body.tenure_months===app.intake.tenure){
        const current=await request<{version:number}>(`applications/${app.id}`,{baseUrl:realApiBase});
        await request(`applications/${app.id}/projections`,{baseUrl:realApiBase,csrf:session.csrf,method:'POST',body:{expected_version:current.version,as_of_date:body.as_of_date,starting_balance_paise:body.starting_balance_paise,horizon_days:body.horizon_days,obligations_confirmed:true,lower_sales_percent:body.lower_sales_percent,reserve_undated_monthly_obligations:true,collection_delay_days:7,commitments:[]}});
        setSaved(true);
      }
    } catch(e) { setError(e instanceof Error?e.message:t('Preview unavailable','अनुमान उपलब्ध नहीं है')); } finally {setBusy(false);}
  }
  return <section className="panel"><h2>{t('Can I afford this EMI?','क्या मैं यह किस्त चुका सकता हूँ?')}</h2>
    <p>{t('Compare the next 90 days using your opening cash. Undated repayments are reserved at the start of each forecast month.','शुरुआती बैलेंस से अगले 90 दिन देखें। बिना तारीख वाले भुगतान हर अनुमानित महीने की शुरुआत में अलग रखे जाते हैं।')}</p>
    <p>{t('The estimate uses median daily receipts and expenses from the last 30 days of statement history. Sales, payment dates and available cash can change.','अनुमान में स्टेटमेंट के अंतिम 30 दिनों की दैनिक आवक और खर्च का मध्यक लिया जाता है। बिक्री, भुगतान की तारीख और उपलब्ध राशि बदल सकती है।')}</p>
    <p>{t('Annual rate','वार्षिक दर')} {app.intake.annualRate??16}% · {t('Existing monthly payments','मौजूदा मासिक भुगतान')} {money(app.intake.obligations,locale,2)}</p>
    <form className="form-stack" onSubmit={compare} onChange={()=>{setResult(null);setError('')}}><fieldset className="form-stack" disabled={busy}>
      <div className="form-row"><label className="field">{t('Loan amount (₹)','लोन राशि (₹)')}<input name="amount" required type="number" min="1000" max="5000000" step=".01" defaultValue={app.intake.amount/100}/></label><label className="field">{t('Months','महीने')}<input name="term" required type="number" min="1" max="60" defaultValue={app.intake.tenure}/></label></div>
      <div className="form-row"><label className="field">{t('Available cash (₹)','उपलब्ध नकदी (₹)')}<input name="balance" required type="number" step=".01"/></label><label className="field">{t('Balance date','बैलेंस की तारीख')}<input name="asOf" required type="date" readOnly={demo} defaultValue={demo?'2026-11-27':new Date().toLocaleDateString('en-CA')}/></label></div>
      <label className="field">{t('Sales drop to try (%)','बिक्री में अनुमानित गिरावट (%)')}<input name="stress" type="number" min="0" max="80" required defaultValue="20"/></label>
      <Button type="submit" disabled={busy}>{t('Compare scenarios','स्थितियों की तुलना करें')}</Button></fieldset></form>
    {error&&<p role="alert" className="error">{error}</p>}
    {saved&&<div className="success">{t('EMI forecast saved for your loan request.','आपके लोन अनुरोध के लिए किस्त का अनुमान सहेजा गया।')} <Button onClick={()=>go('offers')}>{t('Continue to loan estimates','लोन अनुमान देखें')}</Button></div>}
    {result&&!saved&&!demo&&<p className="small">{t('To use this forecast for loan estimates, keep the amount and term the same as your confirmed loan request.','लोन अनुमान के लिए राशि और अवधि अपने पुष्ट लोन अनुरोध जैसी रखें।')}</p>}
    {result&&<div aria-live="polite"><p>{t('Proposed EMI','प्रस्तावित किस्त')} {money(result.emi,locale,2)}</p>{result.scenarios.map(s=><div key={s.name}><h3>{s.name==='expected'?t('Expected sales','सामान्य बिक्री'):t('Lower sales','कम बिक्री')}</h3><p>{t('Lowest closing balance','सबसे कम अंतिम बैलेंस')} {money(s.low.closing_balance_paise,locale,2)} · {s.low.date}</p>
    <ul>{s.payments.map(p=><li key={p.date}>{p.date} · {t('Before EMI','किस्त से पहले')} {money(p.available_before_emi_paise,locale,2)} · {t('After EMI','किस्त के बाद')} {money(p.closing_balance_paise,locale,2)}{p.shortfall_paise>0&&<> · {t('Shortfall','कमी')} {money(p.shortfall_paise,locale,2)}</>}</li>)}</ul></div>)}</div>}
  </section>;
}
