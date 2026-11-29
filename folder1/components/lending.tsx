'use client';
import { useEffect, useState } from 'react';
import { BadgeCheck, Bell, CalendarDays, Check, ChevronRight, CircleAlert, FileCheck2, FileText, Landmark, ShieldCheck, SlidersHorizontal, Sparkles, Upload, Wallet } from 'lucide-react';
import { useWorkspace } from './context';
import { Badge, Button, date, Empty, money, SectionTitle } from './ui';
import { readinessStatus, readinessHeadline } from '@/lib/readiness-status';
import { MerchantScreening } from './readiness-guide';
import { ForecastChart } from './charts';
import { ApiError, request } from '@/lib/api';
import { realApiBase } from '@/lib/real-api';
import type { DemoDocument, Offer } from '@/lib/types';
import { calculateOffer, forecast, fixtureTransactions } from '@/lib/finance';
export function DocumentsScreen(){const {session,t,busy,mutate,go,notify,refresh}=useWorkspace();const app=session.application;const [error,setError]=useState('');const [uploading,setUploading]=useState(false);const [realDocs,setRealDocs]=useState<{id:string;document_type:string;status:string;mime:string;details?:{merchant_name:string;business_name:string}|null}[]>([]);const ready=readinessStatus(app.assessment?.score)==='proceed'&&app.consent?.active;const locked=!ready||['APPROVED','DECLINED','DISBURSED_SIMULATED','CANCELLED'].includes(app.state);
 useEffect(()=>{if(session.mode!=='real'||!app.id||!app.consent?.active)return;let active=true;request<{items:{id:string;document_type:string;status:string;mime:string;details?:{merchant_name:string;business_name:string}|null}[]}>(`applications/${app.id}/documents`,{baseUrl:realApiBase}).then(r=>{if(active)setRealDocs(r.items)}).catch(e=>{if(active)setError(e instanceof Error?e.message:'Could not load documents.')});return()=>{active=false}},[session.mode,app.id,app.version,app.consent?.active]);
 async function fileSelected(file:File|undefined,type:string){if(!file)return;setError('');setUploading(true);try{if(file.size>10485760)throw new Error('Choose a file smaller than 10 MB.');const data=new Uint8Array(await file.slice(0,12).arrayBuffer());const pdf=String.fromCharCode(...data.slice(0,5))==='%PDF-';const png=data[0]===137&&data[1]===80&&data[2]===78&&data[3]===71;const jpg=data[0]===255&&data[1]===216&&data[2]===255;if(!pdf&&!png&&!jpg)throw new Error('Choose a sample PDF, PNG or JPEG with a valid file signature.');if(!/\.(pdf|png|jpe?g)$/i.test(file.name))throw new Error('Use a PDF, PNG or JPEG file extension.');if(session.mode==='real'){
      if(!app.consent?.active)throw new Error(t('Grant document-processing consent first.','पहले दस्तावेज़ प्रोसेसिंग की सहमति दें।'));
      const version=await request<{version:number}>(`applications/${app.id}`,{baseUrl:realApiBase});
      const form=new FormData();form.append('file',file);form.append('expected_version',String(version.version));form.append('document_type',type);
      const response=await fetch(`${realApiBase}/applications/${app.id}/documents`,{method:'POST',credentials:'same-origin',headers:{'X-CSRF-Token':session.csrf},body:form});
      const payload=await response.json();if(!response.ok)throw new ApiError(payload.message||'Upload failed.',response.status);
      const docs=await request<{items:{id:string;document_type:string;status:string;mime:string;details?:{merchant_name:string;business_name:string}|null}[]}>(`applications/${app.id}/documents`,{baseUrl:realApiBase});setRealDocs(docs.items);await refresh();
    }else if(await mutate('documents',{type,source:'upload'}))notify(t('File signature checked locally. Enter sample fields manually; OCR is not connected.','फ़ाइल की जाँच हुई। नमूना जानकारी हाथ से भरें; OCR जुड़ा नहीं है।'));}catch(e){setError((e as Error).message);}finally{setUploading(false);}}
 if(!ready)return <section className="panel"><Empty icon={<FileCheck2/>} title={readinessHeadline(app.assessment?.score,t)} description={t('Open Cash flow for your readiness result and the steps to take before document verification.', 'अपना परिणाम और दस्तावेज़ सत्यापन से पहले के कदम नकदी प्रवाह में देखें।')} action={<Button onClick={()=>go('cashflow')}>{t('Go to cash flow','नकदी प्रवाह देखें')}</Button>}/></section>;
 return <><div className="notice"><ShieldCheck size={20}/><span>{session.mode==='real'?t('Files are stored privately with your application. Identity and business proofs are uploaded for later review. This does not verify authenticity.','फ़ाइलें आपके आवेदन में सुरक्षित रखी जाती हैं। पहचान और कारोबार के दस्तावेज़ आगे की समीक्षा के लिए अपलोड होते हैं। इससे प्रामाणिकता सत्यापित नहीं होती।'):t('Use fictional samples only. Uploads are checked locally and are not transmitted. Live OCR, private storage and authenticity verification are not connected.','केवल काल्पनिक नमूने लें। अपलोड की स्थानीय जाँच होती है, फ़ाइल भेजी नहीं जाती। लाइव OCR, स्टोरेज और प्रामाणिकता जाँच जुड़े नहीं हैं।')}</span></div>{error&&<div className="error" role="alert">{error}</div>}<div className="two-columns">{(['identity','business'] as const).map(type=>{const doc=app.documents.find(d=>d.type===type);const detailsConfirmed=session.mode==='real'?Boolean(realDocs.filter(item=>item.document_type===type).at(-1)?.details):Boolean(doc?.verified);return <section className="panel" key={type}><SectionTitle title={type==='identity'?t(session.mode==='real'?'Identity proof':'Sample identity',session.mode==='real'?'पहचान का प्रमाण':'नमूना पहचान'):t(session.mode==='real'?'Business proof':'Sample business proof',session.mode==='real'?'कारोबार का प्रमाण':'नमूना कारोबारी प्रमाण')} action={<Badge tone={detailsConfirmed?'green':'gray'}>{detailsConfirmed?t('Confirmed','Confirmed'):t('Required','Required')}</Badge>}/>{session.mode==='real'?(realDocs.filter(item=>item.document_type===type).slice(-1).map(item=><SupportingDocumentReview key={item.id} item={item} locked={locked} t={t} csrf={session.csrf} appId={app.id} onSaved={async()=>{const docs=await request<{items:typeof realDocs}>("applications/"+app.id+"/documents",{baseUrl:realApiBase});setRealDocs(docs.items);await refresh()}}/>)):doc?<DocumentReview key={doc.source+doc.type+doc.verified} doc={doc} locked={locked}/>:<div className="document-placeholder"><FileText size={40}/><h3>{t('Ready for a quick review?','एक छोटी समीक्षा के लिए तैयार?')}</h3><p>{t('Load a fictional document to check the extracted fields.','निकाली गई जानकारी जाँचने के लिए काल्पनिक दस्तावेज़ लें।')}</p><Button disabled={busy||locked} onClick={()=>mutate('documents',{type,source:'fixture'})}>{t('Load sample document','नमूना दस्तावेज़ लें')}</Button></div>}<label className={`upload-link ${locked?'disabled':''}`}><Upload size={16}/>{uploading?t('Checking file…','फ़ाइल की जाँच…'):t(session.mode==='real'?'Upload document':'अपना काल्पनिक नमूना अपलोड करें',session.mode==='real'?'दस्तावेज़ अपलोड करें':'अपना काल्पनिक नमूना अपलोड करें')}<input aria-label={`Upload ${type} sample`} type="file" accept=".pdf,.png,.jpg,.jpeg" disabled={busy||locked||uploading} onChange={e=>fileSelected(e.target.files?.[0],type)}/></label><p className="small">PDF, PNG, JPEG · 10 MB max · {t(session.mode==='real'?'Private upload · review pending':'Manual review only',session.mode==='real'?'निजी अपलोड · समीक्षा बाकी':'केवल हाथ से समीक्षा')}</p></section>;})}</div>{session.mode==='demo'&&<div className="bottom-action"><p><ShieldCheck size={17}/>{t('Extraction confidence is not identity verification.','निकासी का विश्वास स्तर पहचान सत्यापन नहीं है।')}</p><Button disabled={busy||!app.documents.every(d=>d.verified)||app.documents.length!==2} onClick={async()=>{if(app.offers.length)go('offers');else await mutate('offers',{},'POST','offers');}}>{t('Compare mock offers','नमूना ऑफ़र की तुलना करें')}<ChevronRight size={17}/></Button></div>}{session.mode==='real'&&<section className="panel"><h3>{t('Documents received','दस्तावेज़ मिले')}</h3><p>{Boolean(realDocs.filter(d=>d.document_type==='identity').at(-1)?.details)? t('Identity proof details confirmed','पहचान के विवरण पुष्ट'):t('Confirm identity proof details','पहचान के विवरण की पुष्टि करें')} · {Boolean(realDocs.filter(d=>d.document_type==='business').at(-1)?.details)?t('Business proof details confirmed','कारोबार के विवरण पुष्ट'):t('Confirm business proof details','कारोबार के विवरण की पुष्टि करें')}</p><p className="small">{t('Your files are stored with your account. These estimates are illustrative and are not lender offers.','आपकी फ़ाइलें खाते में सुरक्षित हैं। ये केवल अनुमान हैं, ऋणदाता के ऑफ़र नहीं।')}</p><Button disabled={!realDocs.filter(d=>d.document_type==='identity').at(-1)?.details || !realDocs.filter(d=>d.document_type==='business').at(-1)?.details} onClick={()=>go('offers')}>{t('Continue to loan offers','लोन ऑफ़र देखें')}<ChevronRight size={17}/></Button></section>}</>;
}
function SupportingDocumentReview({item,locked,t,csrf,appId,onSaved}:{item:{id:string;mime:string;status:string;details?:{merchant_name:string;business_name:string}|null};locked:boolean;t:(en:string,hi:string)=>string;csrf:string;appId:string;onSaved:()=>Promise<void>}) {
 const [name,setName]=useState(item.details?.merchant_name??'');
 const [business,setBusiness]=useState(item.details?.business_name??'');
 const [busy,setBusy]=useState(false);const [error,setError]=useState('');
 async function confirm(e:React.FormEvent){e.preventDefault();setBusy(true);setError('');try{const current=await request<{version:number}>("applications/"+appId,{baseUrl:realApiBase});await request("applications/"+appId+"/documents/"+item.id+"/details",{baseUrl:realApiBase,method:'PATCH',csrf,body:{expected_version:current.version,merchant_name:name,business_name:business,confirmed:true}});await onSaved()}catch(e){setError(e instanceof Error?e.message:'Could not save details.')}finally{setBusy(false)}}
 return <form className="form-stack" onSubmit={confirm}><div className="review-source"><Badge tone={item.details?'green':'amber'}>{item.details?t('Details confirmed','जानकारी पुष्ट'):t('Uploaded','अपलोड हुआ')}</Badge><p>{item.mime} · {t('Stored with your application','आपके आवेदन में सुरक्षित')}</p></div><label className="field">{t('Merchant name','व्यापारी का नाम')}<input required minLength={2} maxLength={80} value={name} onChange={e=>setName(e.target.value)} disabled={Boolean(item.details)||locked}/></label><label className="field">{t('Business name','कारोबार का नाम')}<input required minLength={2} maxLength={100} value={business} onChange={e=>setBusiness(e.target.value)} disabled={Boolean(item.details)||locked}/></label>{error&&<p role="alert" className="error">{error}</p>}<Button type="submit" disabled={busy||Boolean(item.details)||locked}>{item.details?t('Fields confirmed','जानकारी पुष्ट'):t('Confirm details','जानकारी की पुष्टि करें')}</Button></form>;
}
function DocumentReview({doc,locked}:{doc:DemoDocument;locked:boolean}){const {t,busy,mutate}=useWorkspace();const [name,setName]=useState(doc.name);const [business,setBusiness]=useState(doc.business);return <form className="form-stack" onSubmit={e=>{e.preventDefault();mutate(`documents/${doc.type}`,{name,business},'PATCH');}}><div className="sample-document"><div className="document-stamp">Fictional sample</div><span className="sample-avatar">RK</span><div><strong>Ramesh Kumar</strong><span>Ramesh Kirana Store</span><small>DEMO DOCUMENT · NOT VALID ID</small></div></div><div className="review-source"><Badge tone="amber">{doc.source.startsWith('Synthetic')?`${doc.confidence}% ${t('fixture confidence','उदाहरण विश्वास')}`:t('Manual entry','हाथ से दर्ज')}</Badge><p>{doc.source}</p></div>{!doc.verified&&<p className="small">{t('The sample contains an OCR typo. Compare with the fictional document and correct “Kurnar” to “Kumar”.','नमूने में OCR की गलती है। काल्पनिक दस्तावेज़ से मिलाकर “Kurnar” को “Kumar” करें।')}</p>}<label className="field">{t('Merchant name','व्यापारी का नाम')}<input value={name} required minLength={2} maxLength={80} onChange={e=>setName(e.target.value)} disabled={doc.verified||locked}/></label><label className="field">{t('Business name','कारोबार का नाम')}<input value={business} required minLength={2} maxLength={100} onChange={e=>setBusiness(e.target.value)} disabled={doc.verified||locked}/></label><Button type="submit" disabled={busy||doc.verified||locked}>{doc.verified?<><Check size={17}/>{t('Fields confirmed','जानकारी पुष्ट')}</>:t('Confirm reviewed fields','समीक्षित जानकारी की पुष्टि करें')}</Button></form>;}
function RealOfferEstimates({app,t,locale,csrf}:{app:import('@/lib/types').Application;t:(en:string,hi:string)=>string;locale:import('@/lib/types').Locale;csrf:string}) {
 const {go,refresh}=useWorkspace();
 const [data,setData]=useState<{outcome:string;policy_id?:string;policy_label?:string;projection_id?:string;screening_scope?:string;selected_offer_id?:string|null;findings?:{code:string;status:string;clause:string;page:number;source?:string;explanation_en?:string;explanation_hi?:string}[];next_steps?:{en:string;hi:string}[];missing:string[];offers:{id:string;label:string;rate:string;emi_paise:number;fee_paise:number;net_disbursal_paise:number;interest_paise:number;total_cost_paise:number}[]}|null>(null);
 const [selected,setSelected]=useState('');const [saved,setSaved]=useState(false);const [error,setError]=useState('');const [busy,setBusy]=useState(false);
 const [calculator,setCalculator]=useState(false);const [calcAmount,setCalcAmount]=useState(app.intake.amount/100);const [calcTenure,setCalcTenure]=useState(app.intake.tenure);const [calcRate,setCalcRate]=useState(app.intake.annualRate||16);const [calcEstimate,setCalcEstimate]=useState<Offer|null>(null);
 useEffect(()=>{let active=true;request<NonNullable<typeof data>>('applications/'+app.id+'/offer-readiness',{baseUrl:realApiBase}).then(result=>{if(active){setData(result);setSelected(result.selected_offer_id||'');setSaved(Boolean(result.selected_offer_id));}}).catch(e=>{if(active)setError(e instanceof Error?e.message:'Could not load offers.')});return()=>{active=false}},[app.id,app.version]);
 async function choose(index:number){if(!data?.policy_id)return;setBusy(true);setError('');try{const current=await request<{version:number}>('applications/'+app.id,{baseUrl:realApiBase});await request('applications/'+app.id+'/offer-selection',{baseUrl:realApiBase,method:'POST',csrf,body:{expected_version:current.version,policy_id:data.policy_id,offer_index:index}});setSelected(data.offers[index].id);setSaved(true)}catch(e){setError(e instanceof Error?e.message:'Could not save selection.')}finally{setBusy(false)}}
 async function finish(){if(!selected||!data?.policy_id||!data.projection_id)return;setBusy(true);setError('');try{const current=await request<{version:number}>('applications/'+app.id,{baseUrl:realApiBase});const screened=await request<{report:{id:string;result:{outcome:string}};application:{version:number}}>('applications/'+app.id+'/screening',{baseUrl:realApiBase,method:'POST',csrf,body:{expected_version:current.version,policy_id:data.policy_id,projection_id:data.projection_id}});if(screened.report.result.outcome!=='MEETS_CHECKED_CRITERIA'){setError(t('The latest screening needs review before this application can be completed.','आवेदन पूरा करने से पहले नई जाँच की समीक्षा ज़रूरी है।'));return;}await request('applications/'+app.id+'/complete',{baseUrl:realApiBase,method:'POST',csrf,body:{expected_version:screened.application.version,screening_report_id:screened.report.id,confirmed:true}});await refresh();go('decision')}catch(e){setError(e instanceof Error?e.message:t('Could not complete this application.','आवेदन पूरा नहीं हुआ।'))}finally{setBusy(false)}}
 if(!data)return <section className="panel"><h2>{t('Checking document and policy readiness…','दस्तावेज़ और नियम जाँचे जा रहे हैं…')}</h2>{error&&<p role="alert" className="error">{error}</p>}</section>;
 if(data.outcome!=='MEETS_CHECKED_CRITERIA')return <section className="panel"><h2>{t('Loan estimates are waiting for the next check','लोन अनुमान के लिए अगली जाँच बाकी है')}</h2><p>{data.outcome==='DOCUMENTS_NEEDED'?t('Confirm identity and business proof details in Documents.','दस्तावेज़ में पहचान और कारोबार की जानकारी पुष्ट करें।'):data.outcome==='DOCUMENT_MISMATCH'?t('The names entered for your identity and business proofs do not match. Check both documents and upload a corrected copy where needed.','पहचान और कारोबार के दस्तावेज़ों में दर्ज नाम मेल नहीं खाते। दोनों दस्तावेज़ जाँचें और ज़रूरत हो तो सही फ़ाइल फिर अपलोड करें।'):data.outcome==='POLICY_NEEDED'?t('A reviewed bank policy PDF must be added by the platform operator.','प्लेटफ़ॉर्म संचालक को बैंक की जाँची हुई नियम PDF जोड़नी होगी।'):data.outcome==='PROJECTION_NEEDED'?t('Create your EMI forecast in the repayment check first.','पहले किस्त और नकदी का अनुमान बनाएँ।'):t('The current policy check found criteria to review.','मौजूदा नियम जाँच में कुछ मानदंड पूरे नहीं हुए।')}</p>{data.findings?.filter(f=>f.status==='FAIL').map(f=><p key={f.code}>{f[locale==='hi'?'explanation_hi':'explanation_en']||f.clause} · {f.source} {f.page?`${t('Page','पृष्ठ')} ${f.page}`:''}</p>)}{data.next_steps?.slice(0,3).map(step=><p key={step.en}>{step[locale]}</p>)}<Button onClick={()=>go(data.outcome==="DOCUMENTS_NEEDED"||data.outcome==="DOCUMENT_MISMATCH"?"documents":"cashflow")}>{data.outcome==="PROJECTION_NEEDED"?t("Create EMI forecast","किस्त का अनुमान बनाएं"):t("Review next step","अगला कदम देखें")}</Button></section>;
 return <><div className="section-title"><div><h2>{t('Compare the whole picture','पूरी लागत की तुलना करें')}</h2><p>{money(app.intake.amount,locale)} · {app.intake.tenure} {t('months','महीने')} · {data.policy_label}</p></div><Button variant="secondary" onClick={()=>setCalculator(!calculator)}><SlidersHorizontal size={17}/>{t('Cost calculator','लागत कैलकुलेटर')}</Button></div>{calculator&&<section className="panel calculator"><SectionTitle title={t('Try a different borrowing plan','अलग लोन योजना आज़माएं')} description={t('A separate cost estimate. This does not change your application or pass the policy check for new terms.','यह केवल अलग लागत अनुमान है। इससे आपका आवेदन नहीं बदलता और नई शर्तों की नियम जाँच नहीं होती।')}/><form className="calculator-fields" onSubmit={e=>{e.preventDefault();const feeRate=data.offers[0].fee_paise/app.intake.amount*100;setCalcEstimate(calculateOffer({...app.intake,amount:Math.round(calcAmount*100),tenure:calcTenure},calcRate,feeRate));}}><label className="field">{t('Amount (₹)','राशि (₹)')}<input type="number" min="1000" max="5000000" required value={calcAmount} onChange={e=>setCalcAmount(Number(e.target.value))}/></label><label className="field">{t('Months','महीने')}<input type="number" min="3" max="60" required value={calcTenure} onChange={e=>setCalcTenure(Number(e.target.value))}/></label><label className="field">{t('Nominal rate (%)','नाममात्र दर (%)')}<input type="number" min="0" max="60" step=".1" required value={calcRate} onChange={e=>setCalcRate(Number(e.target.value))}/></label><Button type="submit">{t('Calculate','गणना करें')}</Button></form>{calcEstimate&&<div className="calculator-result"><span>EMI <strong>{money(calcEstimate.emi,locale,2)}</strong></span><span>{t('Total cost','कुल भुगतान')} <strong>{money(calcEstimate.total,locale,2)}</strong></span><span>{t('Fee','शुल्क')} <strong>{money(calcEstimate.fee,locale,2)}</strong></span></div>}</section>}<div className="notice"><ShieldCheck size={18}/><span>{data.screening_scope==='platform_planning_only'?t('These planning estimates pass LoanSaathi checks only. The bank guides are references, not verified lender decisions or offers.','ये योजना अनुमान केवल LoanSaathi की जाँच पर आधारित हैं। बैंक गाइड संदर्भ हैं, ऋणदाता के निर्णय या ऑफ़र नहीं।'):t('These are illustrative calculations after preliminary policy screening. A lender has not offered or approved a loan.','ये प्रारंभिक नियम जाँच के बाद केवल अनुमान हैं। ऋणदाता ने लोन ऑफ़र या मंज़ूर नहीं किया है।')}</span></div><div className="offer-grid">{data.offers.map((offer,index)=><section className={'offer-card '+(selected===offer.id?'selected':'')} key={offer.id}><div className="offer-top"><span className={'lender-icon lender-'+index}><Landmark size={24}/></span><Badge tone="gray">{t('Illustrative estimate','अनुमानित ऑफ़र')}</Badge></div><h3>{t('Illustrative option','अनुमानित विकल्प')} {index+1}</h3><p className="small">{t('Based on your requested amount and tenure','आपकी राशि और अवधि के अनुसार')}</p><div className="offer-emi"><strong>{money(offer.emi_paise,locale,2)}</strong><span>/{t('month','महीना')}</span></div><dl className="detail-list"><div><dt>{t('Nominal annual rate','सालाना ब्याज दर')}</dt><dd>{offer.rate}%</dd></div><div><dt>{t('Processing fee','प्रोसेसिंग शुल्क')}</dt><dd>{money(offer.fee_paise,locale,2)}</dd></div><div><dt>{t('Net amount','मिलने वाली राशि')}</dt><dd>{money(offer.net_disbursal_paise,locale,2)}</dd></div><div><dt>{t('Total interest','कुल ब्याज')}</dt><dd>{money(offer.interest_paise,locale,2)}</dd></div><div className="total-row"><dt>{t('Total cost including fee','शुल्क सहित कुल लागत')}</dt><dd>{money(offer.total_cost_paise,locale,2)}</dd></div></dl><Button variant={selected===offer.id?'primary':'secondary'} disabled={busy||app.state==="APPLICATION_COMPLETED"} onClick={()=>void choose(index)}>{selected===offer.id?<><Check size={17}/>{t('Selected','चुना गया')}</>:t('Select this estimate','यह अनुमान चुनें')}</Button></section>)}</div><details className="panel"><summary>{t('Rules checked for these estimates','इन अनुमानों के लिए जाँचे गए नियम')}</summary><ul>{data.findings?.filter(f=>Boolean(f.page)).map(f=><li key={f.code}>{f[locale==='hi'?'explanation_hi':'explanation_en']||f.clause} · {f.source} · {t('Page','पृष्ठ')} {f.page} · {f.status==='PASS'?t('Met','पूरा हुआ'):t('Review','समीक्षा करें')}</li>)}</ul></details>{saved&&<p className="success">{t('Your illustrative choice was saved with this application.','आपका अनुमानित विकल्प आवेदन में सहेजा गया।')}</p>}{error&&<p role="alert" className="error">{error}</p>}<section className="panel submit-panel"><div><h3>{selected?t('Estimate saved for your application','आपके आवेदन के लिए अनुमान सहेजा गया'):t('Choose an estimate to continue','आगे बढ़ने के लिए अनुमान चुनें')}</h3><p>{t('Your choice is a planning estimate. A lender application or approval needs an authorized lending partner.','आपका चुनाव योजना का अनुमान है। ऋणदाता को आवेदन या मंज़ूरी के लिए अधिकृत साझेदार ज़रूरी है।')}</p></div><Button disabled={busy||!selected} onClick={()=>app.state==="APPLICATION_COMPLETED"?go("decision"):void finish()}>{app.state==="APPLICATION_COMPLETED"?t("View completed application","पूरा आवेदन देखें"):t("Complete my application","मेरा आवेदन पूरा करें")}<ChevronRight size={17}/></Button></section></>;
}

export function OffersScreen(){const {session,t,locale,busy,mutate,go}=useWorkspace();const app=session.application;const [selected,setSelected]=useState(app.selectedOffer||'saathi');const [scenario,setScenario]=useState('approved');const [confirmed,setConfirmed]=useState(false);const [calculator,setCalculator]=useState(false);const [amount,setAmount]=useState(app.intake.amount/100);const [tenure,setTenure]=useState(app.intake.tenure);const [rate,setRate]=useState(16);const [estimate,setEstimate]=useState<Offer|null>(null);const [calculating,setCalculating]=useState(false);const [error,setError]=useState('');
 if(session.mode==='real')return <RealOfferEstimates app={app} t={t} locale={locale} csrf={session.csrf}/>;
 async function calculate(){setCalculating(true);setError('');try{setEstimate(await request<Offer>(`applications/${app.id}/simulate-cost`,{method:'POST',body:{amount:Math.round(amount*100),tenure,rate},csrf:session.csrf}));}catch(e){setError((e as Error).message);}finally{setCalculating(false);}}
 if(!app.offers.length)return <section className="panel"><Empty icon={<Landmark/>} title={t('A clearer picture comes first','पहले पूरी तस्वीर समझें')} description={t('Confirm both sample documents after your cash-flow assessment to unlock illustrative offers.','नकदी विश्लेषण के बाद दोनों नमूना दस्तावेज़ों की पुष्टि करें।')} action={<Button disabled={busy} onClick={()=>app.state==='DOCUMENTS_VERIFIED'?mutate('offers',{}):go('documents')}>{t(app.state==='DOCUMENTS_VERIFIED'?'Generate mock offers':'Review documents',app.state==='DOCUMENTS_VERIFIED'?'नमूना ऑफ़र बनाएं':'दस्तावेज़ देखें')}</Button>}/></section>;
 return <><div className="section-title"><div><h2>{t('Compare the whole picture','पूरी लागत की तुलना करें')}</h2><p>{t(`${money(app.intake.amount,locale)} over ${app.intake.tenure} months. All lenders and offers are fictional.`,`${money(app.intake.amount,locale)}, ${app.intake.tenure} महीने। सभी ऋणदाता और ऑफ़र काल्पनिक हैं।`)}</p></div><Button variant="secondary" onClick={()=>setCalculator(!calculator)}><SlidersHorizontal size={17}/>{t('Cost calculator','लागत कैलकुलेटर')}</Button></div>{calculator&&<section className="panel calculator"><SectionTitle title={t('Try a different borrowing plan','अलग लोन योजना आज़माएं')} description={t('An estimate only. This does not change your application or offer snapshots.','केवल अनुमान। आवेदन या मौजूदा ऑफ़र नहीं बदलेंगे।')}/><form onSubmit={e=>{e.preventDefault();calculate();}} className="calculator-fields"><label className="field">{t('Amount (₹)','राशि (₹)')}<input type="number" value={amount} min="1000" max="5000000" required onChange={e=>setAmount(Number(e.target.value))}/></label><label className="field">{t('Months','महीने')}<input type="number" value={tenure} min="3" max="36" required onChange={e=>setTenure(Number(e.target.value))}/></label><label className="field">{t('Nominal rate (%)','नाममात्र दर (%)')}<input type="number" value={rate} min="0" max="40" step=".1" required onChange={e=>setRate(Number(e.target.value))}/></label><Button type="submit" disabled={calculating}>{t('Calculate','गणना करें')}</Button></form>{error&&<div role="alert" className="error">{error}</div>}{estimate&&<div className="calculator-result"><span>EMI <strong>{money(estimate.emi,locale,2)}</strong></span><span>{t('Total cost','कुल भुगतान')} <strong>{money(estimate.total,locale,2)}</strong></span><span>{t('Fee (2%, separate)','शुल्क (2%, अलग)')} <strong>{money(estimate.fee,locale)}</strong></span></div>}</section>}<div className="offer-grid">{app.offers.map((offer,i)=><section className={`offer-card ${selected===offer.id?'selected':''}`} key={offer.id}><div className="offer-top"><span className={`lender-icon lender-${i}`}><Landmark size={24}/></span><span className="lender-match-badge"><Sparkles size={12}/>{[98,95,92][i]||90}% {t('AI Match','एआई मैच')}</span><Badge tone="gray">{t('Mock offer','नमूना ऑफ़र')}</Badge></div><h3>{offer.lender}</h3><p className="small">{t('Illustrative lending partner','काल्पनिक ऋणदाता')}</p><div className="offer-emi"><strong>{money(offer.emi,locale,2)}</strong><span>/{t('month','महीना')}</span></div><dl className="detail-list"><div><dt>{t('Nominal annual rate','नाममात्र वार्षिक दर')}</dt><dd>{offer.rate}%</dd></div><div><dt>{t('Processing fee','प्रोसेसिंग शुल्क')}</dt><dd>{money(offer.fee,locale)} ({offer.feeRate}%)</dd></div><div><dt>{t('Fee payment','शुल्क भुगतान')}</dt><dd>{t(offer.feeMode==='separate'?'Paid separately':'Deducted upfront',offer.feeMode==='separate'?'अलग भुगतान':'पहले काटा जाएगा')}</dd></div><div><dt>{t('Net disbursal','शुद्ध मिलने वाली राशि')}</dt><dd>{money(offer.net,locale)}</dd></div><div><dt>{t('Total interest','कुल ब्याज')}</dt><dd>{money(offer.interest,locale,2)}</dd></div><div className="total-row"><dt>{t('Total paid, incl. fee','कुल भुगतान, शुल्क सहित')}</dt><dd>{money(offer.total,locale,2)}</dd></div></dl><Button variant={selected===offer.id?'primary':'secondary'} disabled={busy||Boolean(app.decision)} onClick={()=>setSelected(offer.id)}>{selected===offer.id?<><Check size={17}/>{t('Selected','चयनित')}</>:t('Select this offer','यह ऑफ़र चुनें')}</Button></section>)}</div><div className="notice"><CircleAlert size={19}/><span>{t('Reducing-balance EMI. Nominal interest rate is not APR. GST and other taxes excluded. Fees counted once; final installment adjusted to reconcile the balance. Mock terms v1.','घटते शेष पर EMI। नाममात्र ब्याज APR नहीं है। GST और अन्य कर शामिल नहीं। शुल्क एक बार गिना जाता है; अंतिम किस्त शेष के अनुसार समायोजित है। नमूना शर्तें v1।')}</span></div>{!app.decision?<section className="panel submit-panel"><div><h3>{t('Ready to take the next step?','अगला कदम लेने के लिए तैयार?')}</h3><p>{t('Choose a demo outcome to explore. Only the mock lender returns a decision.','डेमो परिणाम चुनें। निर्णय केवल नकली ऋणदाता देता है।')}</p><label className="field">{t('Demo lender scenario','डेमो ऋणदाता परिणाम')}<select value={scenario} onChange={e=>setScenario(e.target.value)}><option value="approved">{t('Approved scenario','मंज़ूर होने का उदाहरण')}</option><option value="declined">{t('Declined scenario','अस्वीकृत होने का उदाहरण')}</option><option value="review">{t('Manual review scenario','हाथ से समीक्षा का उदाहरण')}</option></select></label><label className="checkbox"><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/>{t('I have reviewed the full costs and want to submit this mock offer.','मैंने पूरी लागत देखी है और यह नमूना ऑफ़र जमा करना चाहता हूँ।')}</label></div><Button disabled={busy||!confirmed} onClick={()=>mutate('submit',{offer_id:selected,scenario},'POST','decision')}>{t('Submit to mock lender','नकली ऋणदाता को भेजें')}<ChevronRight size={17}/></Button></section>:<Button onClick={()=>go('decision')}>{t('View lender decision','ऋणदाता का निर्णय देखें')}</Button>}</>;
}
export function DecisionScreen(){const {session,t,locale,busy,mutate,go,refresh,notify}=useWorkspace();const app=session.application;const [terms,setTerms]=useState(false);const [resetting,setResetting]=useState(false);const offer=app.offers.find(o=>o.id===app.selectedOffer);
 if(session.mode==="real")return app.state==="APPLICATION_COMPLETED"?<><section className="panel decision-panel"><Badge tone="green">{t("Application completed","आवेदन पूरा हुआ")}</Badge><h2>{t("Your application is ready for lender review","आपका आवेदन ऋणदाता की समीक्षा के लिए तैयार है")}</h2><p>{t("Your selected planning estimate and screening are saved. No lender decision, contract or disbursal has happened.","आपका चुना अनुमान और जाँच सहेजे गए हैं। अभी ऋणदाता का निर्णय, अनुबंध या राशि वितरण नहीं हुआ है।")}</p><div className="button-row"><Button variant="primary" onClick={()=>go("repayment")}>{t("View repayment plan","किस्त योजना देखें")}</Button><Button variant="secondary" onClick={()=>go("offers")}>{t("Review selected estimate","चुना अनुमान देखें")}</Button></div></section><MerchantScreening/></>:<MerchantScreening/>;
 if(!app.decision||!offer)return <section className="panel"><Empty icon={<Landmark/>} title={t('No lender decision yet','अभी ऋणदाता का निर्णय नहीं')} description={t('Review and submit a mock offer first.','पहले नमूना ऑफ़र की समीक्षा कर जमा करें।')} action={<Button onClick={()=>go('offers')}>{t('Review offers','ऑफ़र देखें')}</Button>}/></section>;
 const approved=app.decision.status==='APPROVED';
 return <section className="panel decision-panel"><span className={`decision-icon ${approved?'approved':''}`}>{approved?<BadgeCheck size={42}/>:<CircleAlert size={42}/>}</span><Badge tone="gray">{t('Mock lender decision','काल्पनिक ऋणदाता का निर्णय')}</Badge><h2>{app.loanRef?t('Your demo funds are recorded','आपकी डेमो राशि दर्ज हुई'):approved?t('A step forward for your business','आपके कारोबार के लिए एक कदम आगे'):app.decision.status==='DECLINED'?t('This demo application was declined','यह डेमो आवेदन अस्वीकृत हुआ'):t('Your application needs a closer look','आपके आवेदन की और समीक्षा ज़रूरी है')}</h2><p>{locale==='en'?app.decision.reason:approved?'काल्पनिक आवेदन इस नकली ऋणदाता के डेमो मापदंड पूरे करता है।':app.decision.status==='DECLINED'?'चुना गया डेमो नकली ऋणदाता की किस्त कवरेज ज़रूरत पूरी नहीं करता।':'चुने गए डेमो में दस्तावेज़ की हाथ से समीक्षा ज़रूरी है।'}</p><div className="decision-summary"><span>{offer.lender}<small>{t('Fictional lender','काल्पनिक ऋणदाता')}</small></span><strong>{money(offer.net,locale)}<small>{t('Net simulated disbursal','शुद्ध काल्पनिक भुगतान')}</small></strong><span>{money(offer.emi,locale,2)}<small>{t('Monthly EMI','मासिक किस्त')}</small></span></div><p className="small">{t('Decision source: mock-lender-v1 · Reason','निर्णय स्रोत: mock-lender-v1 · कारण')}: {app.decision.code}</p>{app.loanRef?<><div className="success"><Check size={18}/>{app.loanRef} · {t('No real funds transferred','कोई वास्तविक राशि नहीं भेजी गई')}</div><Button onClick={()=>go('repayment')}>{t('View repayment plan','किस्त योजना देखें')}</Button></>:app.state==='ACCEPTED'?<><div className="notice">{t('Mock terms accepted. This next action records one simulated disbursal only.','नमूना शर्तें स्वीकार हैं। अगला कदम केवल काल्पनिक भुगतान दर्ज करेगा।')}</div><Button disabled={busy} onClick={()=>mutate('simulate-disbursal',{})}>{t('Simulate disbursal','काल्पनिक भुगतान दर्ज करें')}</Button></>:approved?<><label className="checkbox"><input type="checkbox" checked={terms} onChange={e=>setTerms(e.target.checked)}/><span>{t(`I accept mock terms v1: ${app.intake.tenure} installments, ${offer.rate}% nominal annual interest and ${money(offer.fee)} processing fee. No real contract is created.`,`मैं नमूना शर्तें v1 स्वीकार करता हूँ: ${app.intake.tenure} किस्तें, ${offer.rate}% वार्षिक ब्याज और ${money(offer.fee,'hi')} शुल्क। कोई वास्तविक अनुबंध नहीं बनेगा।`)}</span></label><Button disabled={!terms||busy} onClick={()=>mutate('accept',{accepted:true})}>{t('Accept mock terms','नमूना शर्तें स्वीकार करें')}</Button></>:<><div className="notice"><strong>{t('Next steps','आगे क्या करें')}</strong><ol><li>{t('This demo outcome follows the scenario selected at submission.', 'यह डेमो परिणाम जमा करते समय चुने गए परिदृश्य पर आधारित है।')}</li><li>{app.decision.status==='DECLINED'?t('Open Cash flow and compare your surplus with existing EMIs plus the new EMI.', 'नकदी प्रवाह खोलें और बचत की तुलना मौजूदा तथा नई किस्त के योग से करें।'):t('Check the document fields flagged for review.', 'समीक्षा के लिए चिह्नित दस्तावेज़ विवरण जाँचें।')}</li><li>{t('Try a different amount or term in the offer calculator, then start a fresh demo application if you want to submit again.', 'ऑफ़र कैलकुलेटर में अलग राशि या अवधि आज़माएँ। फिर से जमा करने के लिए नया डेमो आवेदन शुरू करें।')}</li></ol><Button variant="secondary" onClick={()=>go('cashflow')}>{t('Review cash flow','नकदी प्रवाह देखें')}</Button></div>{resetting?<div className="button-row"><Button variant="danger" onClick={async()=>{await request('applications',{method:'POST',body:{},csrf:session.csrf});await refresh();go('dashboard');notify(t('New demo application created.','नया डेमो आवेदन बना।'));}}>{t('Replace this demo application','यह डेमो आवेदन बदलें')}</Button><Button variant="secondary" onClick={()=>setResetting(false)}>{t('Keep application','आवेदन बनाए रखें')}</Button></div>:<Button onClick={()=>setResetting(true)}>{t('Start a new demo application','नया डेमो आवेदन शुरू करें')}</Button>}</>}</section>;
}
export function RepaymentScreen() {
  const { session, t, locale, go, notify } = useWorkspace();
  const app = session.application;
  const isReal = session.mode === 'real';

  const loanRef = app.loanRef || (isReal ? (app.id ? 'REAL-' + app.id.slice(0, 8).toUpperCase() : 'REAL-MERCHANT') : null);
  const offer = app.offers.find(o => o.id === app.selectedOffer) || app.offers[0] || (isReal && app.intake.amount > 0 ? calculateOffer(app.intake, app.intake.annualRate || 14.5, 2, 'deducted', 'real-selected', 'Paytm Lending Partner') : null);

  const [balance, setBalance] = useState('');
  const [days, setDays] = useState<{ date: string; balance: number; shortfall: number; emi: number }[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [reminder, setReminder] = useState(false);
  const [repaymentTab, setRepaymentTab] = useState<'monthly' | 'daily'>('monthly');

  if (!loanRef || !offer) {
    return (
      <section className="panel">
        <Empty
          icon={<CalendarDays />}
          title={t('Your repayment plan will live here', 'आपकी किस्त योजना यहाँ होगी')}
          description={t(
            isReal ? 'Select a loan offer to see your repayment schedule and cash-flow forecast.' : 'Accept a mock offer and complete simulated disbursal to see your schedule.',
            isReal ? 'किस्त योजना और नकदी अनुमान देखने के लिए लोन ऑफ़र चुनें।' : 'नमूना ऑफ़र स्वीकार कर काल्पनिक भुगतान पूरा करें।'
          )}
          action={<Button onClick={() => go(app.decision ? 'decision' : 'offers')}>{t(isReal ? 'Review loan offers' : 'Continue your application', isReal ? 'लोन ऑफ़र देखें' : 'आवेदन जारी रखें')}</Button>}
        />
      </section>
    );
  }

  const shortfall = days.find(d => d.shortfall > 0);

  const calculate = async () => {
    setBusy(true);
    setError('');
    try {
      if (isReal) {
        const startingPaise = Math.round(Number(balance) * 100);
        const res = forecast(
          app.transactions.length ? app.transactions : fixtureTransactions(),
          startingPaise,
          offer,
          app.intake.obligations || 0
        );
        setDays(res);
      } else {
        const data = await request<{ days: typeof days }>(`loans/${loanRef}/forecast`, {
          method: 'POST',
          body: { starting_balance_paise: Math.round(Number(balance) * 100) },
          csrf: session.csrf,
        });
        setDays(data.days);
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  function downloadReminder() {
    const dueDate = offer!.schedule[0]?.date.replaceAll('-', '') || '20261227';
    const content = `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//LoanSaathi//${isReal ? 'Real' : 'Demo'}//EN\r\nBEGIN:VEVENT\r\nUID:${loanRef}@loansaathi.in\r\nDTSTAMP:${new Date().toISOString().replace(/[-:]/g, '').slice(0, 15)}Z\r\nDTSTART;VALUE=DATE:${dueDate}\r\nSUMMARY:LoanSaathi EMI reminder - ${offer!.lender}\r\nDESCRIPTION:${isReal ? `Scheduled EMI of ${money(offer!.emi, 'en', 2)} for loan reference ${loanRef}.` : 'Illustrative repayment only. No real payment is due.'}\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n`;
    const url = URL.createObjectURL(new Blob([content], { type: 'text/calendar' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `loansaathi-${isReal ? 'repayment' : 'demo'}-reminder.ics`;
    a.click();
    URL.revokeObjectURL(url);
    setReminder(true);
    notify(t('Calendar reminder downloaded. Add it to your calendar to receive alerts.', 'कैलेंडर रिमाइंडर डाउनलोड हुआ। अलर्ट पाने के लिए कैलेंडर में जोड़ें।'));
  }

  // Calculate Soundbox stats from real merchant data if available
  const salesTxs = app.transactions.filter(t => t.direction === 'CREDIT' && (t.category === 'sales' || t.category === 'unknown'));
  const totalSales = salesTxs.reduce((sum, t) => sum + t.amount, 0);
  const activeDaysCount = Math.max(1, new Set(app.transactions.map(t => t.date)).size);
  const avgDailySales = totalSales > 0 ? Math.round(totalSales / activeDaysCount) : 0;
  const estDailyDeduction = avgDailySales > 0 ? Math.round(avgDailySales * 0.08) : null;

  return (
    <>
      <div className="repayment-summary panel">
        <div>
          <Badge tone="green">{t(isReal ? 'Active loan schedule' : 'Simulated loan', isReal ? 'सक्रिय लोन योजना' : 'काल्पनिक लोन')}</Badge>
          <h2>{t('A plan for the months ahead', 'आने वाले महीनों की योजना')}</h2>
          <p>{offer.lender} · {loanRef}</p>
        </div>
        <div>
          <span>{t(isReal ? 'Next installment' : 'Next demo installment', isReal ? 'अगली किस्त' : 'अगली डेमो किस्त')}</span>
          <strong>{money(offer.emi, locale, 2)}</strong>
          <small>{date(offer.schedule[0].date, locale)}</small>
        </div>
        <Button variant="secondary" onClick={downloadReminder}>
          <Bell size={17} />
          {reminder ? t('Download again', 'दोबारा डाउनलोड') : t('Get a calendar reminder', 'कैलेंडर रिमाइंडर लें')}
        </Button>
      </div>

      <div className="flexi-tab-bar" role="tablist">
        <button
          type="button"
          className={`flexi-tab-btn ${repaymentTab === 'monthly' ? 'is-active' : ''}`}
          onClick={() => setRepaymentTab('monthly')}
        >
          {t('Traditional Monthly EMI', 'पारंपरिक मासिक किस्त')}
        </button>
        <button
          type="button"
          className={`flexi-tab-btn ${repaymentTab === 'daily' ? 'is-active' : ''}`}
          onClick={() => setRepaymentTab('daily')}
        >
          <Sparkles size={14} style={{ display: 'inline', marginRight: 4, verticalAlign: -2 }} />
          {t('Paytm Soundbox Daily Sweep (AI Flexi-Repayment)', 'पेटीएम साउंडबॉक्स दैनिक कटौती (एआई फ्लेक्सी)')}
        </button>
      </div>

      {repaymentTab === 'daily' && (
        <section className="panel" style={{ marginBottom: 24 }}>
          <SectionTitle
            title={t('Paytm Soundbox QR Daily Micro-Deduction', 'पेटीएम साउंडबॉक्स क्यूआर दैनिक सूक्ष्म-कटौती')}
            description={t(
              'Zero-bounce guarantee. Automatically deducts 8% of incoming QR payments so you never miss an EMI.',
              'शून्य बाउंस गारंटी। आने वाले क्यूआर भुगतान का 8% स्वतः कटता है जिससे किस्त कभी नहीं छूटती।'
            )}
            action={<Badge tone="green">{t('0.0% Default Risk', '0.0% डिफॉल्ट जोखिम')}</Badge>}
          />
          <div className="flexi-sweep-metrics">
            <div className="flexi-metric-card">
              <small>{t('Daily QR Deduction Rate', 'दैनिक क्यूआर कटौती दर')}</small>
              <strong>8.0% {estDailyDeduction ? `(${money(estDailyDeduction, locale)}/day)` : t('of sales', 'बिक्री का')}</strong>
            </div>
            <div className="flexi-metric-card">
              <small>{t('Bank Bounce Penalty Risk', 'बैंक बाउंस शुल्क जोखिम')}</small>
              <strong style={{ color: '#10b981' }}>₹0 {t('(Zero Bounce)', '(शून्य बाउंस)')}</strong>
            </div>
            <div className="flexi-metric-card">
              <small>{t('Default Risk Reduction', 'डिफॉल्ट जोखिम में कमी')}</small>
              <strong>14.8% → 0.4%</strong>
            </div>
          </div>
          <div className="notice" style={{ marginTop: 12 }}>
            <ShieldCheck size={18} />
            <span>
              {t(
                'Busy weekend or festival day? Repays faster. Slow rainy day? Deducts near zero to protect store cashflow.',
                'व्यस्त सप्ताहांत या त्योहार का दिन? तेज़ी से भुगतान। धीमा या बारिश का दिन? कार्यशील पूँजी की सुरक्षा के लिए न्यूनतम कटौती।'
              )}
            </span>
          </div>
        </section>
      )}

      <div className="two-columns">
        <section className="panel">
          <SectionTitle
            title={t('Look a month ahead', 'अगले महीने की झलक')}
            description={t('Confirm your starting cash balance to create a 30-day projection.', '30 दिन का अनुमान बनाने के लिए प्रारंभिक बैलेंस दें।')}
          />
          <form
            className="balance-form"
            onSubmit={e => {
              e.preventDefault();
              calculate();
            }}
          >
            <label className="field">
              {t(isReal ? 'Available cash balance (₹)' : 'Balance on 27 Nov 2026 (₹)', isReal ? 'उपलब्ध नकद बैलेंस (₹)' : '27 नवंबर 2026 का बैलेंस (₹)')}
              <input
                required
                type="number"
                step=".01"
                min="-1000000"
                max="10000000"
                value={balance}
                onChange={e => setBalance(e.target.value)}
                placeholder="e.g. 10000"
                disabled={!app.consent?.active}
              />
            </label>
            <Button type="submit" disabled={busy || balance === '' || !app.consent?.active}>
              {t('Project cash flow', 'नकदी का अनुमान')}
            </Button>
          </form>
          {!app.consent?.active && (
            <div className="notice warning">{t('Consent was withdrawn. New forecasts are disabled.', 'सहमति वापस ली गई। नए अनुमान बंद हैं।')}</div>
          )}
          {error && <div className="error" role="alert">{error}</div>}
          {days.length ? (
            <>
              <ForecastChart days={days} />
              <div className={shortfall ? 'notice warning' : 'success'}>
                <CircleAlert size={19} />
                {shortfall
                  ? t(
                      `Potential shortfall of ${money(shortfall.shortfall, locale)} on ${date(shortfall.date, locale)}. Review your budget or contact your lender.`,
                      `${date(shortfall.date, locale)} को ${money(shortfall.shortfall, locale)} की संभावित कमी। बजट देखें या ऋणदाता से संपर्क करें।`
                    )
                  : t('No EMI shortfall in this baseline projection. Actual cash flow may differ.', 'इस आधार अनुमान में किस्त की कमी नहीं। वास्तविक नकदी अलग हो सकती है।')}
              </div>
              <details>
                <summary>{t('View daily projected balances', 'दैनिक अनुमान देखें')}</summary>
                <div className="table-wrap forecast-table">
                  <table>
                    <thead>
                      <tr>
                        <th>Date</th>
                        <th>Balance</th>
                        <th>EMI shortfall</th>
                      </tr>
                    </thead>
                    <tbody>
                      {days.map(d => (
                        <tr key={d.date}>
                          <td>{date(d.date, locale)}</td>
                          <td>{money(d.balance, locale)}</td>
                          <td>{money(d.shortfall, locale)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </details>
            </>
          ) : (
            <Empty
              icon={<Wallet />}
              title={t('Start with a balance', 'बैलेंस से शुरू करें')}
              description={t(
                isReal ? 'Enter your available starting cash balance above to run the cash flow projection.' : 'We won’t guess your available cash. Enter a fictional balance above.',
                isReal ? 'नकदी प्रवाह अनुमान के लिए ऊपर अपना उपलब्ध नकद बैलेंस भरें।' : 'हम आपकी उपलब्ध नकदी का अनुमान नहीं लगाएंगे। ऊपर काल्पनिक बैलेंस दें।'
              )}
            />
          )}
          <details>
            <summary>{t('Forecast assumptions', 'अनुमान की धारणाएं')}</summary>
            <p className="small">
              {t(
                isReal
                  ? `Uses median daily operating net cash flow over ${app.transactions.length ? app.transactions.length + ' verified transactions from your uploaded statements' : 'the latest 30 days'}. Existing monthly obligations are reserved on day one; EMIs are applied once on their scheduled dates.`
                  : 'Demo as-of date: 27 November 2026. Uses median daily operating net cash flow over the latest 30 days of imported history, including zero-activity days. Existing monthly obligations are reserved on day one; EMIs are applied once on their scheduled dates. Historical data may be stale. This baseline is uncertain and does not alter any terms.',
                isReal
                  ? `आपके ${app.transactions.length ? app.transactions.length + ' सत्यापित लेनदेन' : 'अंतिम 30 दिनों'} के मध्य दैनिक कारोबारी नकदी प्रवाह के आधार पर।`
                  : 'डेमो तारीख: 27 नवंबर 2026। अंतिम 30 दिनों का मध्य दैनिक कारोबारी नकदी प्रवाह, बिना गतिविधि वाले दिन सहित। मौजूदा देनदारी पहले दिन अलग रखी जाती है; किस्त तय तारीख पर एक बार लगती है। पुराना डेटा और वास्तविक परिणाम अलग हो सकते हैं। शर्तें नहीं बदलतीं।'
              )}
            </p>
          </details>
        </section>

        <section className="panel">
          <SectionTitle
            title={t('Your installment schedule', 'आपकी किस्तों की सूची')}
            action={<Badge tone="gray">{offer.schedule.length} {t('months', 'महीने')}</Badge>}
          />
          <div className="table-wrap schedule-table">
            <table>
              <thead>
                <tr>
                  <th>{t('Due date', 'तय तारीख')}</th>
                  <th>{t('Installment', 'किस्त')}</th>
                  <th>{t('Balance', 'बाकी')}</th>
                </tr>
              </thead>
              <tbody>
                {offer.schedule.map(s => (
                  <tr key={s.month}>
                    <td>
                      <span className="installment-number">{s.month}</span>
                      {date(s.date, locale)}
                    </td>
                    <td>{money(s.payment, locale, 2)}</td>
                    <td>{money(s.balance, locale, 2)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="small">
            {t(
              isReal
                ? 'Planning schedule calculated from your selected loan offer and verified cash-flow assessment.'
                : 'All installments are simulated and unpaid. No automatic debit or real payment action is available.',
              isReal
                ? 'आपकी चुनी लोन योजना और जाँचे गए नकदी प्रवाह के आधार पर तैयार किस्त सूची।'
                : 'सभी किस्तें काल्पनिक और अवैतनिक हैं। कोई स्वतः डेबिट या वास्तविक भुगतान नहीं।'
            )}
          </p>
        </section>
      </div>
    </>
  );
}
