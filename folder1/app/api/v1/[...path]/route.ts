import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { audit, createSession, newApplication, sessions } from '@/lib/demo-store';
import { demoAffordability, assess, calculateOffer, fixtureTransactions, forecast, parseCsv } from '@/lib/finance';
import type { Stage } from '@/lib/types';
import { readinessStatus } from '@/lib/readiness-status';
export const runtime='nodejs';
export const dynamic='force-dynamic';
const json=(body:unknown,status=200)=>NextResponse.json(body,{status,headers:{'Cache-Control':'no-store'}});
class ApiError extends Error { constructor(message:string,public status=400){super(message);} }
async function handle(req:NextRequest,context:{params:Promise<{path:string[]}>}) {
 try {
  const {path}=await context.params; const route=path.join('/'); const method=req.method;
  // Next.js can normalize the internal URL to localhost even when the browser
  // connects to 127.0.0.1. Preserve the actual HTTP host (including its port).
  const origin = req.headers.get('origin');
  const requestOrigin = new URL(`${req.nextUrl.protocol}//${req.headers.get('host') || req.nextUrl.host}`).origin;
  if(method!=='GET' && origin && origin!==requestOrigin) throw new ApiError('Request origin is not allowed.',403);
  if(route==='auth/demo' && method==='POST') { const {token,session}=createSession(); const res=json(session); res.cookies.set('ls_demo',token,{httpOnly:true,sameSite:'lax',secure:req.nextUrl.protocol==='https:',maxAge:86400,path:'/'}); return res; }
  const token=req.cookies.get('ls_demo')?.value||''; const session=sessions.get(token);
  if(!session || session.expires<Date.now()) throw new ApiError('Open a demo workspace to continue.',401);
  if(method!=='GET' && req.headers.get('x-csrf-token')!==session.csrf) throw new ApiError('Session verification failed. Reload and try again.',403);
  if(route==='auth/me' && method==='GET') return json(session);
  if(route==='auth/logout' && method==='POST') { sessions.delete(token); const res=json({ok:true}); res.cookies.delete('ls_demo'); return res; }
  if(route==='applications' && method==='POST') { session.application=newApplication(); audit(session.application,'New synthetic application created'); return json(session); }
  const app=session.application;
  if(path[0]==='applications' && path[1]!==app.id || path[0]==='loans' && path[1]!==app.loanRef) throw new ApiError('Workspace not found.',404);
  const action=path.slice(2).join('/');
  if (method !== 'GET' && (['documents','offers','submit'].includes(action) || action.startsWith('documents/'))
      && readinessStatus(app.assessment?.score) !== 'proceed') {
    throw new ApiError('A readiness score of 75 is required to continue. Review your cash-flow findings and recalculate.', 409);
  }
  if(path[0]==='applications' && !action && method==='GET') return json(app);
  const active=()=>{if(!app.consent?.active || Date.parse(app.consent.expiresAt)<Date.now()) throw new ApiError('Grant active consent before processing data.',403);};
  const state=(...allowed:Stage[])=>{if(!allowed.includes(app.state)) throw new ApiError('Complete the earlier steps before continuing.',409);};
  let body:Record<string,unknown>={};
  if(method!=='GET' && method!=='DELETE' && !req.headers.get('content-type')?.includes('multipart')) { if(Number(req.headers.get('content-length')||0)>10485760) throw new ApiError('Upload must be below 10 MB.',413); body=await req.json().catch(()=>({})); }
  if(action==='affordability-preview' && method==='POST') {
    active();
    if(app.assessment?.score==null) throw new ApiError('Analyze complete history first.',409);
    const v=z.object({amount_paise:z.number().int().min(100000).max(500000000),tenure_months:z.number().int().min(1).max(60),starting_balance_paise:z.number().int().min(-100000000000).max(100000000000),lower_sales_percent:z.number().int().min(0).max(80),as_of_date:z.literal('2026-11-27')}).parse(body);
    return json(demoAffordability(app.transactions,{...app.intake,amount:v.amount_paise,tenure:v.tenure_months},v.starting_balance_paise,v.lower_sales_percent));
  }
  if(action==='intake' && method==='PATCH') { state('DRAFT','CONSENTED','ANALYZED','DOCUMENTS_VERIFIED','OFFERS_READY'); const intake=z.object({amount:z.number().int().min(100000).max(500000000),purpose:z.string().trim().min(3).max(120),business:z.string().trim().min(3).max(100),tenure:z.number().int().min(3).max(36),debts:z.array(z.object({kind:z.enum(['formal','supplier','family','other']),frequency:z.enum(['daily','weekly','monthly']),amount_paise:z.number().int().positive(),due_date:z.string().date().nullable(),transaction_id:z.string().nullable()})).max(50).optional(),obligations:z.number().int().min(0).max(100000000)}).parse(body);
    if(intake.debts?.length) {
      const total=intake.debts.reduce((sum,d)=>sum+Math.round(d.amount_paise*({monthly:12,weekly:52,daily:365}[d.frequency])/12),0);
      if(total!==intake.obligations) throw new ApiError('Check the monthly total for the listed repayments.');
      const matches=intake.debts.flatMap(d=>d.transaction_id?[d.transaction_id]:[]);
      const eligible=new Set(app.transactions.filter(r=>r.direction==='DEBIT'&&r.category==='debt').map(r=>r.id));
      if(matches.length!==new Set(matches).size||matches.some(id=>!eligible.has(id))) throw new ApiError('Choose a distinct reviewed debt payment for each match.');
    }
    app.intake=intake; app.confirmed=true; app.assessment=null; app.offers=[]; app.documents=[]; app.state=app.consent?.active?'CONSENTED':'DRAFT'; audit(app,'Intake confirmed; derived results invalidated'); }
  else if(action==='consents' && method==='POST') { if(!app.confirmed) throw new ApiError('Confirm your loan details first.',409); if(body.accepted!==true) throw new ApiError('Select the consent checkbox first.'); app.consent={active:true,grantedAt:new Date().toISOString(),expiresAt:new Date(Date.now()+7*86400000).toISOString()}; audit(app,'Consent granted for synthetic transactions, documents and forecast'); if(app.state==='DRAFT') app.state='CONSENTED'; }
  else if(action==='consents' && method==='DELETE') { if(app.consent) app.consent.active=false; app.transactions=[]; app.assessment=null; app.documents=[]; if(!app.loanRef) {app.offers=[];app.selectedOffer=null;app.decision=null;app.state='DRAFT';} audit(app,'Consent revoked; in-memory uploads and derived data deleted'); }
  else if(action==='transactions/import' && method==='POST') { active(); state('CONSENTED','ANALYZED'); let rows;
    if(body.fixture===true) rows=fixtureTransactions();
    else if(Array.isArray(body.rows) && body.rows.length > 0) rows=body.rows;
    else { const csv=z.string().max(10485760).parse(body.csv); const result=parseCsv(csv); if(result.errors.length) return json({message:'Fix the CSV errors before importing.',errors:result.errors.slice(0,30)},400); rows=result.rows; }
    app.transactions=rows; app.assessment=assess(app.transactions,app.intake); if(app.assessment.score!==null) app.state='ANALYZED'; else app.state='CONSENTED'; audit(app,`Transaction batch imported (${rows.length} rows) and cash flow analyzed`);
  }
  else if(action==='readiness' && method==='POST') { active(); state('CONSENTED','ANALYZED'); app.assessment=assess(app.transactions,app.intake); if(app.assessment.score!==null) app.state='ANALYZED'; audit(app,'Readiness calculated with illustrative rules v1'); }
  else if(action==='documents' && method==='POST') { active(); state('ANALYZED','DOCUMENTS_VERIFIED'); const type=z.enum(['identity','business']).parse(body.type); const source=body.source==='upload'?'Manual sample review (OCR not connected)':'Synthetic OCR fixture'; app.documents=app.documents.filter(d=>d.type!==type); app.documents.push({type,name:'Ramesh Kurnar',business:'Ramesh Kirana Store',confidence:87,verified:false,source}); app.state='ANALYZED'; audit(app,'Sample document prepared for manual review'); }
  else if(action.startsWith('documents/') && method==='PATCH') { active(); state('ANALYZED','DOCUMENTS_VERIFIED'); const doc=app.documents.find(d=>d.type===path[3]); if(!doc) throw new ApiError('Sample document not found.',404); const fields=z.object({name:z.string().trim().min(2).max(80),business:z.string().trim().min(2).max(100)}).parse(body); Object.assign(doc,fields,{verified:true}); if(app.documents.length===2 && app.documents.every(d=>d.verified)) app.state='DOCUMENTS_VERIFIED'; audit(app,'Sample fields confirmed by merchant'); }
  else if(action==='offers' && method==='POST') { active(); state('DOCUMENTS_VERIFIED','OFFERS_READY'); app.offers=[calculateOffer(app.intake,16,2),calculateOffer(app.intake,18,1,'deducted','udyam','Udyam Finance'),calculateOffer(app.intake,14.5,3,'separate','pragati','Pragati Lending')]; app.state='OFFERS_READY'; audit(app,'Three mock offer snapshots calculated'); }
  else if(action==='simulate-cost' && method==='POST') { const input=z.object({amount:z.number().int().min(100000).max(500000000),tenure:z.number().int().min(3).max(36),rate:z.number().min(0).max(40)}).parse(body); return json(calculateOffer({...app.intake,...input},input.rate,2)); }
  else if(action==='submit' && method==='POST') { active(); state('OFFERS_READY'); const offer=app.offers.find(o=>o.id===body.offer_id); if(!offer) throw new ApiError('Select a valid mock offer.'); const scenario=z.enum(['approved','declined','review']).parse(body.scenario); const decision=scenario==='approved'?{status:'APPROVED',code:'DEMO_POLICY_PASS',reason:'The synthetic application meets this mock lender’s demonstration criteria.'}:scenario==='declined'?{status:'DECLINED',code:'DEMO_COVERAGE_LOW',reason:'The selected demo scenario does not meet the mock lender’s repayment coverage requirement.'}:{status:'REVIEW_REQUIRED',code:'DEMO_MANUAL_REVIEW',reason:'The selected demo scenario requires manual document review by the mock lender.'}; app.selectedOffer=offer.id; app.decision=decision; app.state=decision.status as Stage; audit(app,`Mock lender returned ${decision.code}`); }
  else if(action==='accept' && method==='POST') { active(); if(app.state==='ACCEPTED') return json(session); state('APPROVED'); if(body.accepted!==true) throw new ApiError('Review and accept the mock terms first.'); app.state='ACCEPTED'; audit(app,'Mock terms v1 explicitly accepted'); }
  else if(action==='simulate-disbursal' && method==='POST') { active(); if(app.loanRef) return json(session); state('ACCEPTED'); app.loanRef=`SIM-${randomSuffix(app.id)}`; app.state='DISBURSED_SIMULATED'; audit(app,'One simulated disbursal recorded; no money transferred'); }
  else if(action==='forecast' && path[0]==='loans' && method==='POST') { active(); if(!app.loanRef) throw new ApiError('Complete simulated disbursal first.',409); const balance=z.number().int().min(-100000000).max(1000000000).parse(body.starting_balance_paise); const offer=app.offers.find(o=>o.id===app.selectedOffer)!; return json({days:forecast(app.transactions,balance,offer,app.intake.obligations)}); }
  else if(action==='cancel' && method==='POST') { state('DRAFT','CONSENTED','ANALYZED','DOCUMENTS_VERIFIED','OFFERS_READY','APPROVED','REVIEW_REQUIRED'); app.state='CANCELLED'; audit(app,'Application cancelled by merchant'); }
  else throw new ApiError('Route not found.',404);
  return json(session);
 } catch(error) { if(error instanceof z.ZodError) return json({message:'Check the entered values.',errors:error.issues.map(e=>`${e.path.join('.')}: ${e.message}`)},400); return json({message:error instanceof Error?error.message:'The request failed. Try again.'},error instanceof ApiError?error.status:500); }
}
function randomSuffix(id:string) {return id.slice(0,8).toUpperCase();}
export { handle as GET, handle as POST, handle as PATCH, handle as DELETE };
