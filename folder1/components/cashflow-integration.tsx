'use client';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { request, ApiError } from '@/lib/api';
import { realApiBase } from '@/lib/real-api';
import { useWorkspace } from './context';
import { Button, SectionTitle } from './ui';

type Row = {external_ref:string;date:string;description:string;direction:string;amount_paise:number;balance_paise:number|null;category:string;source_page:number;source_row:number;correction_note:string};
type Doc = {pages:number;rows:number;id:string;status:string;error_code?:string;failed_job_id?:string};
const categories = ['sales','operating_credit','inventory','rent','salary','utilities','operating_other','debt','transfer','reversal','loan_proceeds','household','unknown'];
const errorText = (e: unknown) => e instanceof ApiError ? [e.message,...e.details].join(' ') : e instanceof Error ? e.message : 'Request failed.';

export function StatementUpload({onFile,disabled}:{onFile:(file:File)=>void;disabled?:boolean}) {
  const ref=useRef<HTMLInputElement>(null);
  const {t}=useWorkspace();
  return <div className="upload-zone" onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();const file=e.dataTransfer.files[0];if(file&&!disabled)onFile(file);}}>
    <h3>{t('Drop your statement, passbook or CSV here','अपनी स्टेटमेंट, पासबुक या CSV यहाँ छोड़ें')}</h3>
    <p>{t('PDF, CSV, PNG or JPG up to 10 MB. All document types supported.','PDF, CSV, PNG या JPG 10 MB तक। सभी दस्तावेज़ समर्थित हैं।')}</p>
    <input ref={ref} type="file" accept=".csv,text/csv,application/pdf,.pdf,image/png,image/jpeg,.png,.jpg,.jpeg,.webp" hidden aria-label="Upload Statement" disabled={disabled} onChange={e=>{const file=e.target.files?.[0];if(file)onFile(file);e.target.value='';}}/>
    <Button variant="secondary" disabled={disabled} onClick={()=>ref.current?.click()}>{t('Choose a file','फ़ाइल चुनें')}</Button>
  </div>;
}

export function StatementReview({children}:{children:(onFile:(file:File)=>void,processing:boolean)=>ReactNode}) {
  const {session,refresh,t} = useWorkspace();
  const app = session.application;
  const path = `applications/${app.id}`;
  const [docs,setDocs] = useState<Doc[]>([]);
  const [selected,setSelected] = useState('');
  const [rows,setRows] = useState<Row[]>([]);
  const [warnings,setWarnings] = useState<string[]>([]);
  const [working,setWorking] = useState(false);
  const [error,setError] = useState('');
  const [nemotronAccepted,setNemotronAccepted] = useState(false);
  const [reviewed,setReviewed] = useState(false);
  const [complete,setComplete] = useState(false);
  const [start,setStart] = useState('');
  const [end,setEnd] = useState('');
  const [page,setPage] = useState(0);
  const [statementPageCount,setStatementPageCount] = useState(0);
  const api = <T,>(suffix:string, body?:unknown, method='POST') => request<T>(`${path}/${suffix}`,{baseUrl:realApiBase,...(body === undefined ? {} : {body,method,csrf:session.csrf})});
  async function reload() {const data=await api<{items:Doc[]}>('documents');setDocs(data.items);}
  useEffect(()=>{let live=true; const load=()=>request<{items:Doc[]}>(`${path}/documents`,{baseUrl:realApiBase}).then(d=>{if(live)setDocs(d.items)}).catch(e=>{if(live)setError(errorText(e))});void load();const timer=setInterval(load,5000);return()=>{live=false;clearInterval(timer)}},[path]);
  useEffect(()=>{
    if(!docs.length||!docs.every(d=>d.status==='REVIEWED')||start||end||!app.transactions.length)return;
    const dates=app.transactions.map(row=>row.date).filter(value=>/^\d{4}-\d{2}-\d{2}$/.test(value)).sort();
    if(dates.length){setStart(dates[0]);setEnd(dates[dates.length-1]);}
  },[docs,app.transactions,start,end]);
  async function run(fn:()=>Promise<void>) {setWorking(true);setError('');try{await fn();}catch(e){setError(errorText(e));}finally{setWorking(false);}}
  async function version() {return (await request<{version:number}>(path,{baseUrl:realApiBase})).version;}
  async function open(doc:Doc) {
    const d=await api<{extraction:{rows:Row[];pages?:{page:number;text:string}[];ai_proposed_rows?:Row[];warnings?:string[]};reviewed_rows:Row[]|null}>(`documents/${doc.id}`);
    setSelected(doc.id);setRows(d.reviewed_rows ?? d.extraction.ai_proposed_rows ?? d.extraction.rows ?? []);setWarnings(d.extraction.warnings ?? []);setStatementPageCount(d.extraction.pages?.length ?? 0);setReviewed(false);setComplete(false);setPage(0);setNemotronAccepted(false);
  }
  function edit(index:number,key:keyof Row,value:unknown) {setRows(old=>old.map((r,i)=>i===index?{...r,[key]:value}:r));setReviewed(false);}
  async function upload(file:File) {
    if(file.size>10485760)throw new Error('Choose a file smaller than 10 MB.');
    const form=new FormData();form.append('file',file);form.append('expected_version',String(await version()));
    const response=await fetch(`${realApiBase}/${path}/documents`,{method:'POST',credentials:'same-origin',headers:{'X-CSRF-Token':session.csrf},body:form});
    const d=await response.json();if(!response.ok)throw new Error(d.message || 'Upload failed.');
    setSelected('');setRows([]);setStart('');setEnd('');setComplete(false);await reload();await refresh();
  }
  async function confirmHistory(){
    if(!start||!end){setError(t('Enter the start and end dates shown on your statement.','स्टेटमेंट पर दी गई शुरू और समाप्ति तिथि दर्ज करें।'));document.getElementById('statement-history-confirmation')?.scrollIntoView({behavior:'smooth',block:'center'});return;}
    if(start>end){setError(t('The end date must be on or after the start date.','समाप्ति तिथि शुरू की तारीख के बाद होनी चाहिए।'));document.getElementById('statement-period-end')?.focus();return;}
    if(!complete){setError(t('Check the box to confirm that these statements cover the complete history for this period.','इस अवधि का पूरा इतिहास शामिल होने की पुष्टि के लिए बॉक्स चुनें।'));document.getElementById('complete-history-attestation')?.scrollIntoView({behavior:'smooth',block:'center'});return;}
    await api('transactions/confirm',{expected_version:await version(),period_start:start,period_end:end,complete_history:true,reviewed_all_rows:true});
    await api('readiness',{expected_version:await version()});setComplete(false);await refresh();
  }
  async function suggestRowsWithNemotron(){
    if(!selected)return;
    if(rows.length&&!window.confirm(t('Replace the current draft with Nemotron row suggestions? Review every result against the original statement.','क्या मौजूदा मसौदे को Nemotron के सुझावों से बदलें? हर सुझाव मूल स्टेटमेंट से मिलाएँ।')))return;
    await run(async()=>{
      const result=await api<{rows:Row[];model:string}>(`documents/${selected}/extract-with-ai`,{expected_version:await version(),external_processing_accepted:true});
      setRows(result.rows);setPage(0);setReviewed(false);setNemotronAccepted(false);
      setWarnings(current=>[...current,t('Nemotron suggestions are unverified. Check dates, amounts, direction and descriptions against the source page.','Nemotron के सुझाव अपुष्ट हैं। तारीख, राशि, दिशा और विवरण मूल पन्ने से जाँचें।')]);
      await refresh();
    });
  }
  return <div className="form-stack">
    {children(file=>void run(()=>upload(file)),working)}
    {error&&<p className="error" role="alert">{error}</p>}
    {working&&<p role="status">{t('Saving or loading…','सहेजा या लोड किया जा रहा है…')}</p>}
    <h3>{t('Statement checklist','स्टेटमेंट की जाँच सूची')}</h3>
    <p>{!docs.length?t('Upload a statement to start.','शुरू करने के लिए स्टेटमेंट अपलोड करें।'):app.dataConfirmed?t('Statement period confirmed.','स्टेटमेंट अवधि की पुष्टि हुई।'):t('Review each statement, then confirm the full date range below.','हर स्टेटमेंट जाँचें और नीचे पूरी अवधि की पुष्टि करें।')}</p>
    {docs.map((d,i)=><div className="statement-item" key={d.id} id={i===0?'statement-document-list':undefined}>
      <span>{t('Statement','स्टेटमेंट')} {i+1} — {d.status}{d.error_code?` (${d.error_code})`:''}</span>
      {['NEEDS_REVIEW','REVIEWED'].includes(d.status)&&<p>{t(`${d.pages} pages read · ${d.rows} extracted rows`,`${d.pages} पन्ने पढ़े · ${d.rows} पंक्तियाँ मिलीं`)}{!d.rows&&d.status==='NEEDS_REVIEW'&&t(' · Open Review rows to enter missing transactions or upload an equivalent CSV.',' · पंक्तियाँ देखें और लेनदेन जोड़ें या समकक्ष CSV अपलोड करें।')}</p>}
      <div className="button-row">
        {d.status==='NEEDS_REVIEW'&&!d.rows&&d.pages>0&&<Button variant="secondary" disabled={working} onClick={()=>void run(async()=>{await api(`documents/${d.id}/remap`,{expected_version:await version()});await reload();await refresh();await open(d);})}>{t('Read saved pages again','सहेजे पन्ने फिर पढ़ें')}</Button>}
        {d.failed_job_id&&<Button variant="secondary" disabled={working} onClick={()=>void run(async()=>{await request(`jobs/${d.failed_job_id}/retry`,{baseUrl:realApiBase,method:'POST',csrf:session.csrf,body:{expected_version:await version()}});await reload();await refresh();})}>{t('Retry processing','पुनः प्रयास करें')}</Button>}
        <Button variant="secondary" disabled={working||!['NEEDS_REVIEW','REVIEWED'].includes(d.status)} onClick={()=>void run(()=>open(d))}>{t('Review rows','पंक्तियाँ देखें')}</Button>
        <Button variant="danger" disabled={working} onClick={()=>{if(!window.confirm(t(`Remove Statement ${i+1}? This permanently deletes the uploaded file and any extracted rows. Cash-flow analysis must be repeated.`,`स्टेटमेंट ${i+1} हटाएँ? अपलोड की गई फ़ाइल और निकाली गई पंक्तियाँ स्थायी रूप से हटेंगी। नकदी प्रवाह विश्लेषण दोबारा करना होगा।`)))return;void run(async()=>{await api(`documents/${d.id}`,{expected_version:await version()},'DELETE');if(selected===d.id){setSelected('');setRows([]);}setStart('');setEnd('');setComplete(false);await reload();await refresh();});}}>{t('Remove','हटाएँ')}</Button>
      </div>
    </div>)}
    {docs.some(d=>['QUEUED','PROCESSING'].includes(d.status))&&<p className="notice">{t('Extraction is queued or running. This list updates automatically.','निष्कर्षण जारी है या कतार में है। सूची स्वतः अपडेट होती है।')}</p>}
    {selected&&<>
      <a href={`${realApiBase}/${path}/documents/${selected}/file`} target="_blank" rel="noreferrer">{t('Open original statement','मूल स्टेटमेंट खोलें')}</a>
      {warnings.map((w,i)=><p className="notice warning" key={i}>{w}</p>)}
      <p className="small">{t('If a page says no transactions were mapped, it could not read this statement layout automatically. This is recoverable. Add rows yourself below or ask Nemotron to suggest rows from the statement text.','अगर किसी पन्ने पर लेनदेन नहीं मिले लिखा है, तो इस स्टेटमेंट का लेआउट अपने आप नहीं पढ़ा गया। इसे ठीक किया जा सकता है। नीचे पंक्तियाँ जोड़ें या Nemotron से सुझाव लें।')}</p>
      <div className="notice warning">
        <strong>{t('Optional Nemotron transaction extraction','वैकल्पिक Nemotron लेनदेन निष्कर्षण')}</strong>
        <p>{t(`Nemotron can suggest rows from OCR text on all ${statementPageCount || 'statement'} pages. The text may include names, account identifiers, descriptions and amounts. Use synthetic or properly redacted statements and continue only if authorized to share the text with your configured NVIDIA or OmniRoute provider. The original PDF is not sent. Every page is processed in batches, and you must review all suggested rows against the statement.`,`Nemotron स्टेटमेंट के सभी ${statementPageCount || 'पन्नों'} के OCR पाठ से लेनदेन सुझा सकता है। पाठ में नाम, खाता पहचान, विवरण और राशि हो सकती है। सिंथेटिक या सही तरह से छिपाया गया स्टेटमेंट लें और यह पाठ NVIDIA या OmniRoute को भेजने की अनुमति होने पर ही आगे बढ़ें। मूल PDF नहीं भेजी जाती। सभी पन्नों को हिस्सों में पढ़ा जाएगा। हर सुझाई गई पंक्ति मूल स्टेटमेंट से जाँचें।`)}</p>
        <label className="checkbox"><input type="checkbox" checked={nemotronAccepted} onChange={event=>setNemotronAccepted(event.target.checked)} disabled={working}/>{t('I confirm this statement text is safe and authorized to send for transaction-row suggestions.','मैं पुष्टि करता/करती हूँ कि यह स्टेटमेंट पाठ लेनदेन सुझावों के लिए भेजना सुरक्षित और अधिकृत है।')}</label>
        <Button variant="secondary" disabled={working||!nemotronAccepted} onClick={()=>void suggestRowsWithNemotron()}>{working?t('Preparing suggestions…','सुझाव तैयार हो रहे हैं…'):t(`Suggest rows from all ${statementPageCount || 'statement'} pages`,`सभी ${statementPageCount || 'स्टेटमेंट'} पन्नों से पंक्तियाँ सुझाएँ`)}</Button>
      </div>
      <div className="table-wrap statement-review-table"><table><thead><tr>{['Reference','Date','Description','Direction','Amount (paise)','Balance (paise)','Category','Page','Row','Correction note',''].map((h,i)=><th key={i}>{h}</th>)}</tr></thead><tbody>{rows.slice(page*20,page*20+20).map((r,i)=>{const index=page*20+i;return <tr key={index}>
        {(['external_ref','date','description'] as const).map(k=><td key={k}><input aria-label={`${k} ${index+1}`} type={k==='date'?'date':'text'} value={r[k]} onChange={e=>edit(index,k,e.target.value)}/></td>)}
        <td><select aria-label={`Direction ${index+1}`} value={r.direction} onChange={e=>edit(index,'direction',e.target.value)}><option>CREDIT</option><option>DEBIT</option></select></td>
        {(['amount_paise','balance_paise'] as const).map(k=><td key={k}><input type="number" step="1" aria-label={`${k} ${index+1}`} value={r[k]??''} onChange={e=>edit(index,k,e.target.value===''?null:Number(e.target.value))}/></td>)}
        <td><select aria-label={`Category ${index+1}`} value={r.category} onChange={e=>edit(index,'category',e.target.value)}>{categories.map(c=><option key={c}>{c}</option>)}</select></td>
        {(['source_page','source_row'] as const).map(k=><td key={k}><input type="number" min="1" aria-label={`${k} ${index+1}`} value={r[k]??''} onChange={e=>edit(index,k,Number(e.target.value))}/></td>)}
        <td><input aria-label={`Correction note ${index+1}`} value={r.correction_note??''} onChange={e=>edit(index,'correction_note',e.target.value)}/></td>
        <td><Button variant="ghost" onClick={()=>{setRows(old=>old.filter((_,n)=>n!==index));setReviewed(false);setPage(0)}}>{t('Remove','हटाएँ')}</Button></td></tr>})}</tbody></table></div>
      <div className="button-row"><Button variant="secondary" disabled={!page} onClick={()=>setPage(page-1)}>Previous</Button><span>{rows.length} rows · {page+1}/{Math.max(1,Math.ceil(rows.length/20))}</span><Button variant="secondary" disabled={(page+1)*20>=rows.length} onClick={()=>setPage(page+1)}>Next</Button><Button variant="ghost" onClick={()=>{setRows(old=>[...old,{external_ref:`manual-${Date.now()}`,date:'',description:'',direction:'CREDIT',amount_paise:0,balance_paise:null,category:'unknown',source_page:1,source_row:old.length+1,correction_note:'Manual entry'}]);setReviewed(false);setPage(Math.floor(rows.length/20))}}>Add row</Button></div>
      <label className="checkbox"><input type="checkbox" checked={reviewed} onChange={e=>setReviewed(e.target.checked)}/>{t('I reviewed every row against the original statement.','मैंने सभी पंक्तियाँ मूल स्टेटमेंट से मिलाई हैं।')}</label>
      <Button disabled={working||!reviewed||!rows.length} onClick={()=>void run(async()=>{await api(`documents/${selected}`,{expected_version:await version(),rows,confirmed:true},'PATCH');setSelected('');setRows([]);await reload();await refresh();})}>{t('Save reviewed transactions','समीक्षित लेनदेन सहेजें')}</Button>
    </>}
    {docs.length>0&&docs.every(d=>d.status==='REVIEWED')&&<>
      <p className="small">{t('Suggested dates use your first and last transaction. Check them against the statement and edit if the statement starts earlier or ends later.','सुझाई गई तारीखें पहले और आखिरी लेनदेन से ली गई हैं। इन्हें स्टेटमेंट से मिलाएँ और जरूरत हो तो बदलें।')}</p>
      <div className="form-row" id="statement-history-confirmation"><label className="field">{t('Statement period start','स्टेटमेंट अवधि शुरू')}<input type="date" value={start} onChange={e=>{setStart(e.target.value);setComplete(false)}}/></label><label className="field">{t('Statement period end','स्टेटमेंट अवधि समाप्त')}<input id="statement-period-end" type="date" value={end} onChange={e=>{setEnd(e.target.value);setComplete(false)}}/></label></div>
      <label className="checkbox"><input id="complete-history-attestation" type="checkbox" checked={complete} onChange={e=>setComplete(e.target.checked)}/>{t('These statements cover my complete history for this period, including days without transactions. I reviewed all rows.','इस अवधि का पूरा इतिहास शामिल है, बिना लेनदेन वाले दिन भी। मैंने सभी पंक्तियाँ जाँच ली हैं।')}</label>
      <Button disabled={working} onClick={()=>void run(confirmHistory)}>{t('Confirm history & analyze cash flow','इतिहास पुष्ट करें और नकदी प्रवाह विश्लेषित करें')}</Button>
    </>}
  </div>;
}

type AIReport={stale:boolean;result:{explanation:string;locale:string;model:string;disclaimer:string}};
export function CashflowAI() {
  const {session,locale,t}=useWorkspace();
  const [accepted,setAccepted]=useState(false),[working,setWorking]=useState(false),[error,setError]=useState('');
  const [report,setReport]=useState<AIReport|null>(null);
  const app=session.application;
  useEffect(()=>{setReport(null);setError('');let live=true;if(session.mode==='real'&&app.consent?.active)void request<{items:AIReport[]}>(`applications/${app.id}/reports?kind=ai_cashflow`,{baseUrl:realApiBase}).then(d=>{if(live)setReport(d.items.find(r=>!r.stale&&r.result.locale===locale&&r.result.model?.toLowerCase().includes('nemotron'))??null)}).catch(()=>{});return()=>{live=false}},[app.id,app.version,locale,session.mode,app.consent?.active]);
  if(session.mode==='demo')return <section className="panel"><SectionTitle title={t('AI cash-flow review','AI नकदी प्रवाह समीक्षा')}/><p>{t('Demo calculations use synthetic transactions. Sign in to analyze confirmed statement data with Nemotron.','डेमो गणना काल्पनिक लेनदेन पर है। पुष्ट स्टेटमेंट का विश्लेषण करने के लिए साइन इन करें।')}</p></section>;
  async function analyze(){setWorking(true);setError('');try{const r=await request<AIReport>(`applications/${app.id}/cashflow-explanation`,{baseUrl:realApiBase,method:'POST',csrf:session.csrf,body:{expected_version:app.version,locale,external_processing_accepted:true}});setReport(r);}catch(e){setError(errorText(e));}finally{setWorking(false)}}
  return <section className="panel cashflow-ai"><SectionTitle title={t('AI cash-flow review','AI नकदी प्रवाह समीक्षा')} description={t('Understand your calculated results with Nemotron.','Nemotron के साथ गणना के परिणाम समझें।')}/>
    <label className="checkbox"><input type="checkbox" checked={accepted} onChange={e=>setAccepted(e.target.checked)}/>{t('Allow calculated monthly totals, EMI metrics and platform criteria to be sent to the configured Nemotron provider. Transaction rows and original files are not sent for this explanation.','गणना किए गए मासिक कुल, EMI आँकड़े और प्लेटफ़ॉर्म मानदंड कॉन्फ़िगर किए गए Nemotron प्रदाता को भेजने की अनुमति दें। इस व्याख्या के लिए लेनदेन पंक्तियाँ और मूल फ़ाइलें नहीं भेजी जातीं।')}</label>
    <Button disabled={working||!accepted||!app.assessment} onClick={()=>void analyze()}>{working?t('Analyzing…','विश्लेषण जारी…'):t('Explain my cash flow','मेरा नकदी प्रवाह समझाएँ')}</Button>
    {!app.assessment&&<p className="small">{t('Confirm your statement history and calculate cash flow first.','पहले स्टेटमेंट इतिहास पुष्ट करें और नकदी प्रवाह की गणना करें।')}</p>}
    {error&&<p className="error" role="alert">{error}</p>}
    {report&&<><ul className="ai-explanation assistant-bullets">{report.result.explanation.split(/\r?\n/).map(line=>line.trim().replace(/^(?:[-*•]|\d+[.)])\s*/, '')).filter(Boolean).map((line,i)=><li key={i}>{line}</li>)}</ul><p className="small">{report.result.model}</p><p className="notice">{t('AI explanation, not a bank decision. Check figures against the calculated results above.','AI व्याख्या बैंक का निर्णय नहीं है। ऊपर गणना किए गए आँकड़ों से मिलान करें।')}</p></>}
  </section>;
}
