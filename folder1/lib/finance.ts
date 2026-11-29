import Decimal from 'decimal.js';
import type { Assessment, Intake, Offer, Transaction } from './types';
const round = (n: Decimal) => n.toDecimalPlaces(0, Decimal.ROUND_HALF_UP);
export const median = (values: number[]) => { const a = [...values].sort((a,b)=>a-b); const m = Math.floor(a.length/2); return a.length ? a.length % 2 ? a[m] : (a[m-1]+a[m])/2 : 0; };
export function calculateOffer(intake: Intake, rate: number, feeRate: number, feeMode: Offer['feeMode'] = 'separate', id = 'saathi', lender = 'Saathi Capital'): Offer {
  const p = new Decimal(intake.amount); const r = new Decimal(rate).div(1200); const n = intake.tenure;
  const emi = round(r.isZero() ? p.div(n) : p.mul(r).mul(r.add(1).pow(n)).div(r.add(1).pow(n).sub(1)));
  let balance = p; const schedule: Offer['schedule'] = []; let interestTotal = new Decimal(0);
  for(let i=1;i<=n;i++) { const interest = round(balance.mul(r)); const payment = i===n ? balance.add(interest) : Decimal.min(emi,balance.add(interest)); const principal = payment.sub(interest); balance = balance.sub(principal); interestTotal = interestTotal.add(interest); schedule.push({month:i,date:new Date(Date.UTC(2026,10+i,27)).toISOString().slice(0,10),payment:payment.toNumber(),principal:principal.toNumber(),interest:interest.toNumber(),balance:balance.toNumber()}); }
  const fee = round(p.mul(feeRate).div(100));
  return {id,lender,rate,feeRate,feeMode,emi:emi.toNumber(),fee:fee.toNumber(),net:(feeMode==='deducted'?p.sub(fee):p).toNumber(),interest:interestTotal.toNumber(),total:p.add(interestTotal).add(fee).toNumber(),schedule};
}
export function assess(transactions: Transaction[], intake: Intake): Assessment {
  const grouped = new Map<string,{inflow:number;outflow:number}>();
  const dates = transactions.map(t=>t.date).sort();
  for(const t of transactions) { if(['transfer','reversal','debt'].includes(t.category)) continue; const key=t.date.slice(0,7); const m=grouped.get(key)||{inflow:0,outflow:0}; if(t.direction==='CREDIT' && t.category==='sales') m.inflow+=t.amount; if(t.direction==='DEBIT') m.outflow+=t.amount; grouped.set(key,m); }
  const months = [...grouped.entries()].sort().map(([key,m])=>({month:new Date(key+'-02').toLocaleDateString('en-IN',{month:'short'}),...m,surplus:m.inflow-m.outflow}));
  const mean = months.reduce((s,m)=>s+m.inflow,0)/(months.length||1); const volatility = mean ? Math.sqrt(months.reduce((s,m)=>s+(m.inflow-mean)**2,0)/months.length)/mean : 0;
  const medianSurplus=median(months.map(m=>m.surplus)); const proposedEmi=calculateOffer(intake,16,2).emi; const coverage=medianSurplus/(intake.obligations+proposedEmi); const positiveRatio=months.filter(m=>m.surplus>0).length/(months.length||1);
  const enough=dates.length>0 && (Date.parse(dates.at(-1)!)-Date.parse(dates[0]))/86400000>=89 && mean>0 && months.length>=3;
  const score=enough ? (coverage>=1.5?40:coverage>=1?20:0)+(volatility<=.2?30:volatility<=.5?15:0)+(positiveRatio>=.8?30:positiveRatio>=.5?15:0) : null;
  return {proposedEmi,score,band:score===null?'Insufficient data':score>=75?'Stronger readiness':score>=45?'Needs review':'Limited readiness',months,coverage,volatility,medianSurplus,positiveRatio,reasons:score===null?['Add at least 90 days of dated sales and operating expenses.']:[`Operating surplus covers existing obligations and the estimated EMI ${coverage.toFixed(1)} times.`,`Monthly sales variation is ${(volatility*100).toFixed(1)}%.`,`${Math.round(positiveRatio*100)}% of months have a positive operating surplus.`]};
}
export function parseCsv(csv: string): {rows:Transaction[];errors:string[]} {
  const lines=csv.replace(/^\uFEFF/,'').trim().split(/\r?\n/); const errors:string[]=[]; const rows:Transaction[]=[]; const seen=new Set<string>();
  if(lines[0]!=='transaction_id,date,direction,amount_inr,category') return {rows,errors:['Use the exact CSV header: transaction_id,date,direction,amount_inr,category']};
  lines.slice(1).forEach((line,i)=>{ const [id,date,direction,amount,category,...extra]=line.split(',').map(v=>v.trim()); const error=(s:string)=>errors.push(`Row ${i+2}: ${s}`);
    if(!id || !date || !category || extra.length || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0,10)!==date) return error('Invalid ID, date, or number of columns.');
    if(date>'2026-11-27') return error('Date is after the demo as-of date (27 Nov 2026).');
    if(direction!=='CREDIT' && direction!=='DEBIT') return error('Direction must be CREDIT or DEBIT.');
    if(!/^\d+(\.\d{1,2})?$/.test(amount) || Number(amount)<=0 || Number(amount)>10000000) return error('Amount must be positive INR, with at most two decimal places (maximum ₹1 crore).');
    if(!['sales','inventory','rent','utilities','salary','other','debt','transfer','reversal'].includes(category)) return error('Unknown category. Use sales, inventory, rent, utilities, salary, other, debt, transfer, or reversal.');
    if(seen.has(id)) return error('Duplicate transaction ID.'); seen.add(id); rows.push({id,date,direction,amount:new Decimal(amount).mul(100).toNumber(),category});
  });
  if(!lines.slice(1).length) errors.push('Add at least one transaction row.');
  return {rows,errors};
}
export function fixtureTransactions(): Transaction[] {
  const rows:Transaction[]=[];
  for(let month=6;month<=9;month++) for(let day=1;day<=28;day++) { const date=new Date(Date.UTC(2026,month,day)).toISOString().slice(0,10); rows.push({id:`sale-${month}-${day}`,date,direction:'CREDIT',amount:Math.round((5600+(month-6)*220+Math.sin(day)*700)*100),category:'sales'},{id:`cost-${month}-${day}`,date,direction:'DEBIT',amount:Math.round((4300+Math.cos(day)*400)*100),category:'inventory'}); }
  return rows;
}
export function forecast(transactions:Transaction[], startingBalance:number, offer:Offer, obligations:number) {
  const grouped = new Map<string,number>(); for(const t of transactions) if(!['debt','transfer','reversal'].includes(t.category)) grouped.set(t.date,(grouped.get(t.date)||0)+(t.direction==='CREDIT'?t.amount:-t.amount));
  const sortedDates = transactions.map(t=>t.date).sort();
  const last = sortedDates.at(-1);
  const startDate = last ? Date.parse(last) : Date.UTC(2026,10,27);
  const daily=Array.from({length:30},(_,i)=>grouped.get(new Date(startDate-i*86400000).toISOString().slice(0,10))||0); const net=daily.length?Math.round(median(daily)):0; let balance=startingBalance;
  return Array.from({length:30},(_,i)=>{ const date=new Date(startDate+(i+1)*86400000).toISOString().slice(0,10); const emi=offer.schedule.find(s=>s.date===date)?.payment||(i===29?offer.emi:0); const before=balance+net-(i===0?obligations:0); balance=before-emi; return {date,balance,shortfall:emi?Math.max(0,emi-before):0,emi}; });
}

/** Synthetic workspace uses its fixed statement and schedule dates for reproducible previews. */
export function demoAffordability(rows:Transaction[], intake:Intake, opening:number, stress:number) {
  const offer=calculateOffer(intake,16,2);
  const dayMs=86400000;
  const start=Date.UTC(2026,10,27);
  const last=Math.max(...rows.map(row=>Date.parse(row.date)));
  const daily=Array.from({length:30},()=>({sales:0,cost:0}));
  for(const row of rows) {
    const bucket=daily[(last-Date.parse(row.date))/dayMs];
    if(!bucket) continue;
    if(row.direction==='CREDIT'&&row.category==='sales') bucket.sales+=row.amount;
    if(row.direction==='DEBIT'&&!['debt','transfer','reversal'].includes(row.category)) bucket.cost+=row.amount;
  }
  const sales=Math.round(median(daily.map(d=>d.sales)));
  const cost=Math.round(median(daily.map(d=>d.cost)));
  function debtDue(day:string, reserve:boolean) {
    if(!intake.debts?.length) return reserve?intake.obligations:0;
    return intake.debts.reduce((sum,d)=>{
      if(!d.due_date) return sum+(reserve?Math.round(d.amount_paise*({monthly:12,weekly:52,daily:365}[d.frequency])/12):0);
      const elapsed=(Date.parse(day)-Date.parse(d.due_date))/dayMs;
      if(elapsed<0) return sum;
      const calendar=new Date(day);
      const monthEnd=new Date(Date.UTC(calendar.getUTCFullYear(),calendar.getUTCMonth()+1,0)).getUTCDate();
      const due=d.frequency==='daily'||(d.frequency==='weekly'?elapsed%7===0:calendar.getUTCDate()===Math.min(Number(d.due_date.slice(-2)),monthEnd));
      return sum+(due?d.amount_paise:0);
    },0);
  }
  return {emi:offer.emi,scenarios:['expected','lower_sales'].map(name=>{
    let balance=opening;
    const days=Array.from({length:90},(_,i)=>{
      const date=new Date(start+(i+1)*dayMs).toISOString().slice(0,10);
      const payment=offer.schedule.find(p=>p.date===date)?.payment??0;
      const available=balance+Math.round(sales*(name==='expected'?100:100-stress)/100)-cost-debtDue(date,i===0||date.endsWith('-01'));
      balance=available-payment;
      return {date,emi:payment,closing_balance_paise:balance,available_before_emi_paise:available,shortfall_paise:payment?Math.max(0,-balance):0};
    });
    return {name,low:days.reduce((a,b)=>a.closing_balance_paise<=b.closing_balance_paise?a:b),payments:days.filter(d=>d.emi)};
  })};
}
