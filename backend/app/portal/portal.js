const $ = id => document.getElementById(id);
const money = paise => new Intl.NumberFormat("en-IN", {style:"currency", currency:"INR"}).format(paise / 100);
const human = code => code.toLowerCase().replaceAll("_", " ");
const api = "/api/real/v1";
const params = new URLSearchParams(location.search);
const screenSections = {
  chat: ["intake", "consent", "voice"],
  consent: ["consent"],
  documents: ["upload"],
  cashflow: ["readiness", "projection"],
  offers: ["policy", "search"],
  decision: ["readiness", "projection", "policy", "search"],
  repayment: ["projection"],
  saathi: ["help"]
};
const selectedSections = Object.hasOwn(screenSections, params.get("screen")) ?
  screenSections[params.get("screen")] : null;
if (selectedSections) {
  document.documentElement.classList.add("embedded");
  const visible = new Set(selectedSections.map(id => $(id).closest("details")));
  for (const section of document.querySelectorAll("#work > details")) {
    section.hidden = !visible.has(section);
    section.open = !section.hidden;
  }
  $("language").value = params.get("locale") === "hi" ? "hi" : "en";
  if (params.get("screen") === "offers") {
    const caption = document.createElement("p");
    caption.textContent = $("language").value === "hi"
      ? "इस खाते में प्रारंभिक जाँच उपलब्ध है। ऋणदाता के ऑफ़र के लिए साझेदार कनेक्शन ज़रूरी है।"
      : "Review your preliminary screening here. Live loan offers require a lender connection.";
    $("policy").closest("details").querySelector("summary").after(caption);
  }
}
let csrf, app, notice, signingUp = false, proposal, forecast, screening, recorder;
let workerPoll, busy = false;
const el = (tag, text) => Object.assign(document.createElement(tag), {textContent:text ?? ""});
const status = message => { $("status").textContent = message; };
const version = () => ({expected_version:app.version});
const path = suffix => "/applications/" + app.id + suffix;
async function request(url, method="GET", body) {
  const headers = {};
  if (method !== "GET") {
    if (csrf) headers["X-CSRF-Token"] = csrf;
    headers["Idempotency-Key"] = crypto.randomUUID();
    if (body && !(body instanceof FormData)) {
      headers["Content-Type"] = "application/json";
      body = JSON.stringify(body);
    }
  }
  const response = await fetch(api + url, {method, headers, body});
  if (response.ok && response.headers.get("Content-Type")?.includes("audio/")) return response.blob();
  const data = await response.json();
  if (!response.ok) throw Object.assign(new Error([data.message,...Object.entries(data.field_errors || {}).map(([k,v])=>k+" "+JSON.stringify(v))].join(" ")), {code:data.code});
  return data;
}
function run(fn) {
  return async event => {
    event?.preventDefault();
    if (busy) return;
    busy = true;
    status("Working…");
    try { await fn(event); if ($("status").textContent === "Working…") status(""); }
    catch (error) { status(error.message); }
    finally { busy = false; }
  };
}
const click = (id,fn) => $(id).onclick = run(fn);
const submit = (id,fn) => $(id).onsubmit = run(e=>fn(new FormData(e.target)));
function button(label,fn) {
  const b = el("button",label); b.type="button"; b.onclick=run(fn); return b;
}
function view(id) {
  if(id!=="work" && recorder?.state==="recording") recorder.stop();
  for (const name of ["auth","home","work"]) $(name).hidden = name!==id;
  $("logout").hidden = id==="auth";
  clearTimeout(workerPoll);
}
function current(data) {
  app = data.application || data;
  $("stage").textContent = "Application status · "+human(app.state)+"\n"+(app.next_step?.[$("language").value] || "");
}
function clearReports() {
  forecast = screening = null;
  for (const id of ["metrics","forecast","findings"]) $(id).replaceChildren();
  $("complete").hidden = true;
}
const fieldSpecs = [
  ["amount_paise","Proposed loan (₹)","number"],["tenure_months","Term (months)","number"],
  ["annual_rate","Annual rate (%)","number"],["first_emi_date","First EMI date","date"],
  ["obligations_paise","Existing monthly obligations (₹)","number"],["fee_paise","Fee (₹)","number"],
  ["fee_mode","Fee payment","select",["separate","deducted"]],["business_type","Business type","text"],["purpose","Loan purpose","text"]
];
function field(type,options) {
  const node=document.createElement(type==="select"?"select":"input");
  if(type==="select") for(const value of options) node.add(new Option(human(value),value));
  else { node.type=type; if(type==="number") node.step="any"; }
  return node;
}
for(const [key,label,type,options] of fieldSpecs) {
  const wrapper=el("label",label), input=field(type,options);
  input.name=key;input.required=true;wrapper.append(input);$("fields").append(wrapper);
}
function fillIntake(values) {
  for(const [key] of fieldSpecs) if(values[key]!=null) $("intake").elements[key].value=key.endsWith("_paise")?values[key]/100:values[key];
}
function intakeValues(form) {
  const values=Object.fromEntries(form);
  for (const key of Object.keys(values)) {
    if(key.endsWith("_paise")) values[key]=Math.round(Number(values[key])*100);
    if(key==="tenure_months") values[key]=Number(values[key]);
  }
  if (app?.intake?.debts?.length) {
    if (values.obligations_paise !== app.intake.obligations_paise)
      throw new Error("Edit itemized repayments in My application.");
    values.debts = app.intake.debts;
  }
  return values;
}
async function home(resume = false) {
  view("home");
  const list=await request("/applications");
  if (resume && selectedSections && list.items.length) {
    const recent = params.get("application") || sessionStorage.getItem("loansaathi-active-application");
    await openApp((list.items.find(item => item.id === recent) || list.items[0]).id);
    return;
  }
  $("applications").replaceChildren(...list.items.map(item=>button((item.intake?.purpose || "Application")+" · "+human(item.state),()=>openApp(item.id))));
}
async function consentList() {
  const {items}=await request(path("/consents"));
  const active=[...new Set(items.filter(x=>x.active).flatMap(x=>x.scopes))];
  $("granted").textContent=active.length?"Active permissions · "+active.map(human).join(", "):"No active permissions.";
  return active;
}
async function openApp(id) {
  $("work").inert=true;
  try {
    await loadApplication(id);
    sessionStorage.setItem("loansaathi-active-application", id);
  }
  finally { $("work").inert=false; }
}
async function loadApplication(id) {
  view("work");current(await request("/applications/"+id));clearReports();
  commitments.replaceChildren();
  for(const form of ["intake","consent","upload","coverage","projection","voice"]) $(form).reset();
  for(const key of ["transcript","reply","documents","review","citations"]) $(key).replaceChildren();
  $("suggest").hidden=$("speak").hidden=$("audio").hidden=true;
  proposal=null;fillIntake(app.intake);
  $("dictation").hidden=true;
  notice=await request("/consent-notice");$("notice").textContent=notice.wording[$("language").value];
  $("scopes").replaceChildren(...Object.entries(notice.purposes).map(([scope,explanation])=>{
    const label=el("label");const check=field("checkbox");check.name="scope";check.value=scope;
    label.append(check," "+explanation);return label;
  }));
  const scopes=await consentList();
  if(scopes.includes("DOCUMENT_PROCESSING")) await documents();
  const policies=await request("/policies");
  $("policy").replaceChildren(...policies.items.map(p=>new Option(p.label,p.id)));
  if(app.coverage) {
    $("coverage").elements.period_start.value=app.coverage.start;
    $("coverage").elements.period_end.value=app.coverage.end;
    $("projection").elements.as_of_date.value=app.coverage.end;
  }
  if(scopes.includes("TRANSACTION_ANALYSIS") && scopes.includes("REPAYMENT_FORECAST")) {
    for(const [kind,show] of [["projection",showForecast],["screening",showScreen]]) {
      const list=await request(path("/reports?kind="+kind));
      const report=list.items.find(r=>!r.stale);if(report) show(report);
    }
  }
}
$("language").onchange=()=>{$("notice").textContent=notice.wording[$("language").value];current(app);if(screening) showScreen(screening);};
$("switchAuth").onclick=()=>{
  signingUp=!signingUp;$("nameField").hidden=!signingUp;$("account").elements.name.required=signingUp;
  $("authSubmit").textContent=signingUp?"Create account":"Sign in";$("switchAuth").textContent=signingUp?"Use existing account":"Create an account";
};
submit("account",async form=>{
  const body=Object.fromEntries(form);if(!signingUp) delete body.name;
  csrf=(await request("/auth/"+(signingUp?"register":"login"),"POST",body)).csrf_token;
  $("account").reset();await home();
});
click("logout",async()=>{
  await request("/auth/logout","POST");csrf=null;app=null;
  location.replace(location.pathname==="/workspace"?"/login?mode=account":"/");
});
click("back",home);
click("create",async()=>openApp((await request("/applications","POST")).id));
submit("intake",async form=>{
  const body={...version(),values:intakeValues(form),confirmed:true};
  current(proposal?await request(path("/voice/"+proposal+"/confirm"),"POST",{...body,transcript_reviewed:true}):await request(path("/intake"),"PATCH",body));
  proposal=null;clearReports();status("Loan details confirmed.");
});
submit("consent",async form=>{
  current(await request(path("/consents"),"POST",{...version(),scopes:form.getAll("scope"),accepted:true,notice_version:notice.version}));
  await consentList();status("Consent saved.");
});
click("withdraw",async()=>{if(confirm("Withdraw consent and queue uploaded and derived data for deletion?")){await request(path("/consents"),"DELETE");await openApp(app.id);status("Consent withdrawn.");}});
submit("upload",async form=>{form.set("expected_version",app.version);current(await request(path("/documents"),"POST",form));clearReports();await documents();status("Statement received.");});
async function documents() {
  clearTimeout(workerPoll);const id=app.id;
  const {items}=await request(path("/documents"));if(app?.id!==id || $("work").hidden)return;
  $("documents").replaceChildren(...items.map((d,i)=>{
    if(d.failed_job_id) return button("Retry statement "+(i+1)+" · "+human(d.error_code || "processing failed"),async()=>{
      current(await request(path("")));current(await request("/jobs/"+d.failed_job_id+"/retry","POST",version()));await documents();
    });
    return button("Statement "+(i+1)+" · "+human(d.status),()=>review(d.id));
  }));
  if(items.some(d=>!["FAILED","REVIEWED","NEEDS_REVIEW"].includes(d.status))) workerPoll=setTimeout(()=>documents().catch(e=>status(e.message)),1800);
}
const categories="sales operating_credit inventory rent salary utilities operating_other debt transfer reversal loan_proceeds household unknown".split(" ");
async function review(id) {
  const doc=await request(path("/documents/"+id));current(await request(path("")));
  if(!["REVIEWED","NEEDS_REVIEW"].includes(doc.status)) throw Error("Extraction status: "+human(doc.status)+".");
  const panel=$("review");panel.replaceChildren(el("h3","Review transactions"));
  const original=el("a","Open uploaded statement");original.href=api+path("/documents/"+id+"/file");original.target="_blank";original.rel="noopener";panel.append(original);
  for(const warning of doc.extraction.warnings || [])panel.append(el("p",warning));
  const form=el("form"),scroll=el("div"),table=el("table"),head=table.createTHead().insertRow(),body=table.createTBody();scroll.className="scroll";
  for(const label of ["Date","Description","Direction","Amount (₹)","Balance (₹)","Category","Page","Row",""]) head.append(el("th",label));
  const specs=[["date","date"],["description","text"],["direction","select",["CREDIT","DEBIT"]],["amount_paise","number"],["balance_paise","number"],["category","select",categories],["source_page","number"],["source_row","number"]];
  function add(data={}) {
    const row=body.insertRow();row.dataset.ref=data.external_ref || crypto.randomUUID();
    for(const [name,type,options] of specs) {
      const input=field(type,options);input.name=name;input.setAttribute("aria-label",name);input.required=!["balance_paise","description"].includes(name);
      if(data[name]!=null)input.value=name.endsWith("_paise")?data[name]/100:data[name];
      else if(name==="category")input.value="unknown";
      row.insertCell().append(input);
    }
    row.insertCell().append(button("Remove",()=>row.remove()));
  }
  const rows=doc.reviewed_rows ?? doc.extraction.rows ?? [];rows.forEach(add);
  if(doc.status==="NEEDS_REVIEW" && doc.extraction.pages?.length) {
    panel.append(button("Suggest rows with Nemotron",async()=>{
      if(!confirm("Send OCR text from all statement pages in small batches to the configured Nemotron provider? It may contain names, account identifiers, transaction descriptions and amounts. Use synthetic or redacted statements, and proceed only if authorized."))return;
      if(body.rows.length && !confirm("Replace the current draft rows with Nemotron suggestions? Review every result against the source statement."))return;
      const data=await request(path("/documents/"+id+"/extract-with-ai"),"POST",{...version(),external_processing_accepted:true});
      current(data);body.replaceChildren();data.rows.forEach(add);status("Nemotron suggestions are unverified. Compare each row with the source page.");
    }));
  }
  scroll.append(table);form.append(scroll,button("Add row",()=>add({source_page:1,source_row:body.rows.length+1})),el("button","Confirm reviewed rows"));panel.append(form);
  form.onsubmit=run(async()=>{
    const rows=[...body.rows].map(row=>{
      const item={external_ref:row.dataset.ref};
      for(const input of row.querySelectorAll("input,select")) {
        const key=input.name, value=input.value;
        item[key]=key.endsWith("_paise")?(value===""?null:Math.round(Number(value)*100)):key.startsWith("source_")?Number(value):value;
      }return item;
    });
    current(await request(path("/documents/"+id),"PATCH",{...version(),confirmed:true,rows}));
    clearReports();panel.replaceChildren();await documents();status("Rows confirmed. Confirm the statement period next.");
  });
}
submit("coverage",async form=>{
  current(await request(path("/transactions/confirm"),"POST",{...version(),...Object.fromEntries(form),complete_history:true,reviewed_all_rows:true}));
  clearReports();$("projection").elements.as_of_date.value=app.coverage.end;status("Transaction history confirmed.");
});
click("readiness",async()=>{
  const data=await request(path("/readiness"),"POST",version());current(data);
  const r=data.report.result, existing=app.intake.obligations_paise;
  const hi=$("language").value==="hi", score=r.platform_readiness.score;
  const heading=score==null?(hi?"अधिक जानकारी चाहिए":"More information needed"):
    score>=75?(hi?"आप आगे बढ़ सकते हैं":"You can proceed to screening"):
    score>=45?(hi?"आगे बढ़ने से पहले समीक्षा ज़रूरी है":"Review needed before proceeding"):
    (hi?"आगे बढ़ने से पहले तैयारी सुधारें":"Improve your readiness before continuing");
  const lines=[heading+(score==null?"":" · "+score+"/100"),(hi?"मौजूदा मासिक किस्तें ":"Existing monthly EMIs ")+money(existing)+" + "+money(r.proposed_emi_paise)+" = "+money(existing+r.proposed_emi_paise)];
  if(score!=null && score<75) {
    lines.push(hi?`75 तक पहुँचने के लिए ${75-score} और अंक चाहिए।`:`You need ${75-score} more points to reach 75.`);
    for(const f of r.platform_readiness.findings.filter(f=>f.status!=="FULL_POINTS"))
      lines.push(f[hi?"explanation_hi":"explanation_en"]+" · "+f.observed+" · "+f.points+(hi?" अंक":" points"));
  }
  lines.push(...r.reasons,...(r.next_steps || []).map((step,i)=>(i+1)+". "+step[hi?"hi":"en"]));
  $("metrics").replaceChildren(...lines.flatMap((line,i)=>i?[document.createElement("br"),document.createTextNode(line)]:[document.createTextNode(line)]));
});
function showForecast(report) {
  forecast=report;
  const panel=$("forecast");
  panel.replaceChildren(el("h3","Projected EMI shortfalls"));
  for(const scenario of report.result.scenarios) {
    const details=el("details");
    details.append(el("summary",human(scenario.scenario)+" · Maximum shortfall "+money(scenario.max_shortfall_paise)));
    for(const day of scenario.days.filter(d=>d.emi_paise)) {
      details.append(el("p",day.date+" · EMI "+money(day.emi_paise)+" · Shortfall "+money(day.shortfall_paise)+" · Closing balance "+money(day.closing_balance_paise)));
    }
    panel.append(details);
  }
  for(const warning of report.result.warnings) panel.append(el("p",warning));
}
const commitments=el("div");
const addCommitment=button("Add dated payment or collection",()=>{
  const group=el("fieldset"); group.className="grid";group.append(el("legend","Upcoming transaction"));
  for(const [name,title,type,options] of [["kind","Type","select",["existing_debt","extra_expense","extra_collection"]],["date","Due date","date"],["amount","Amount (₹)","number"],["label","Description","text"]]){
    const label=el("label",title),input=field(type,options);input.name=name;input.required=true;label.append(input);group.append(label);
  }
  group.append(button("Remove transaction",()=>group.remove()));commitments.append(group);
});
$("projection").lastElementChild.before(commitments,addCommitment);
submit("projection",async form=>{
  const dated=[...commitments.children].map(group=>{
    const values=Object.fromEntries([...group.querySelectorAll("input,select")].map(i=>[i.name,i.value]));
    return {kind:values.kind,date:values.date,label:values.label,amount_paise:Math.round(Number(values.amount)*100)};
  });
  const data=await request(path("/projections"),"POST",{...version(),as_of_date:form.get("as_of_date"),starting_balance_paise:Math.round(Number(form.get("balance"))*100),horizon_days:Number(form.get("days")),commitments:dated,obligations_confirmed:true});
  current(data);clearReports();showForecast(data.report);
});
function showScreen(report) {
  screening=report;const result=report.result,panel=$("findings");
  const hi=$("language").value==="hi";
  const labels={
    MEETS_CHECKED_CRITERIA:["Your application meets the checked criteria","आपका आवेदन जाँचे गए मानदंडों पर खरा उतरा है"],
    CRITERIA_NOT_MET:["Your application cannot proceed because these criteria were not met","मानदंड पूरे न होने के कारण आपका आवेदन आगे नहीं बढ़ सकता"],
    MORE_INFORMATION_NEEDED:["More information is needed","कुछ और जानकारी चाहिए"],
    MANUAL_REVIEW_REQUIRED:["Your application needs further review","आपके आवेदन की आगे समीक्षा चाहिए"]
  };
  panel.replaceChildren(el("h3",labels[result.outcome]?.[hi?1:0] || human(result.outcome)),el("p",result.policy_label));
  if(result.score!=null) panel.append(el("p",(hi?"तैयारी का स्कोर":"Readiness score")+" · "+result.score+"/100"));
  for(const reason of result.reasons || []) panel.append(el("p",reason));
  for(const f of result.findings) {
    const observed=f.observed ?? (hi?"अपर्याप्त जानकारी":"Insufficient data");
    const points=f.points==null?human(f.status):f.points+(hi?" अंक":" points");
    panel.append(el("p",f["explanation_"+$("language").value]+" · "+points+"\n"+(hi?"आपके आँकड़ों में":"Observed value")+": "+observed+"\n"+f.clause+"\n"+f.source));
  }
  if(result.next_steps?.length) {
    const steps=el("ol");
    for(const step of result.next_steps) steps.append(el("li",hi?step.hi:step.en));
    panel.append(el("h4",hi?"आगे क्या करें":"Next steps"),steps);
  }
  if(result.projection_id && result.outcome!=="MEETS_CHECKED_CRITERIA") {
    const form=el("form"), output=el("div");
    const amount=field("number"), term=field("number");
    Object.assign(amount,{min:1000,max:5000000,step:0.01,value:app.intake.amount_paise/100,required:true});
    Object.assign(term,{min:1,max:60,step:1,value:app.intake.tenure_months,required:true});
    for(const [input,label] of [[amount,hi?"लोन राशि (₹)":"Loan amount (₹)"],[term,hi?"अवधि (महीने)":"Term in months"]]) {
      const wrapper=el("label",label); wrapper.append(input); form.append(wrapper);
    }
    output.setAttribute("aria-live","polite");
    form.append(el("button",hi?"अनुमानित परिणाम देखें":"Preview adjusted terms"),output);
    form.oninput=()=>output.replaceChildren();
    form.onsubmit=run(async()=>{
      const inputs=[amount,term]; inputs.forEach(input=>input.disabled=true);
      output.replaceChildren();
      try {
        const preview=await request(path("/screening-preview"),"POST",{screening_report_id:report.id,
          amount_paise:Math.round(Number(amount.value)*100),tenure_months:Number(term.value)});
        output.append(el("p",labels[preview.outcome][hi?1:0]),el("p",
          (hi?"मासिक किस्त ":"Monthly EMI ")+money(preview.emi_paise)+" · "+(hi?"कवरेज ":"Coverage ")+Number(preview.coverage).toFixed(2)+"× · "+(hi?"शुल्क सहित कुल ":"Total including fee ")+money(preview.total_cost_paise)));
        const actions=el("ol");
        for(const step of preview.next_steps) actions.append(el("li",step[hi?"hi":"en"]));
        output.append(actions);
        if(app.state!=="APPLICATION_COMPLETED" && app.state!=="CANCELLED") output.append(button(hi?"नई शर्तें सहेजें":"Save adjusted terms",async()=>{
          const values={...app.intake,amount_paise:Math.round(Number(amount.value)*100),tenure_months:Number(term.value)};
          current(await request(path("/intake"),"PATCH",{...version(),values,confirmed:true}));
          clearReports();
          status(hi?"तैयारी की गणना करें, नया अनुमान बनाएँ और फिर जाँच चलाएँ।":"Recalculate readiness, generate a new projection, then run screening again.");
        }));
      } finally { inputs.forEach(input=>input.disabled=false); }
    });
    panel.append(el("h4",hi?"कम राशि या लंबी अवधि आज़माएँ":"Try a smaller amount or a longer term"),form);
  }
  panel.append(el("p",hi?"यह प्रारंभिक जाँच है। ऋण पर अंतिम निर्णय ऋणदाता करता है।":"This is a preliminary screening. Loan approval requires a lender decision."));
  $("complete").hidden=app.state!=="SCREENED" || result.outcome!=="MEETS_CHECKED_CRITERIA";
}
click("screen",async()=>{
  const data=await request(path("/screening"),"POST",{...version(),projection_id:forecast?.id ?? null,policy_id:$("policy").value});current(data);showScreen(data.report);
});
click("complete",async()=>{current(await request(path("/complete"),"POST",{...version(),screening_report_id:screening.id,confirmed:true}));$("complete").hidden=true;status("Application completed. "+app.completion_means);});
submit("search",async form=>{
  const params=new URLSearchParams({query:form.get("query"),semantic:String(form.has("semantic"))});
  const result=await request(path("/policies/"+encodeURIComponent($("policy").value)+"/search?"+params));
  $("citations").replaceChildren(...result.citations.map(c=>el("p",c.text+"\n"+c.source+(c.page?" · Page "+c.page:""))));
  if(!result.citations.length) $("citations").textContent="No matching clause found.";
});
const policyHelp=el("label"),policyCheck=field("checkbox");
policyCheck.name="with_policy";policyHelp.append(policyCheck," Answer from the selected policy with local AI");
$("help").lastElementChild.before(policyHelp);
submit("help",async form=>{
  const data=await request(path("/guidance"),"POST",{message:form.get("message"),locale:$("language").value,
    use_ai:form.has("ai") || form.has("with_policy"),policy_id:form.has("with_policy")?$("policy").value:null});
  const evidence=data.citations.map(c=>(data.source==="retrieval_only"?c.text+"\n":"")+c.source+(c.page?" · Page "+c.page:""));
  $("reply").textContent=[data.reply,data.ai_guidance,...evidence].filter(Boolean).join("\n");$("speak").hidden=false;
});
click("speak",async()=>{
  const blob=await request(path("/speech"),"POST",{text:$("reply").textContent,locale:$("language").value});
  if($("audio").src)URL.revokeObjectURL($("audio").src);$("audio").src=URL.createObjectURL(blob);$("audio").hidden=false;await $("audio").play();
});
const dictation=el("div");dictation.id="dictation";dictation.hidden=true;
const targetLabel=el("label","Fill one field from the transcript");
const targetField=el("select");
for(const [key,label] of fieldSpecs.filter(([key])=>key!=="fee_mode")) targetField.add(new Option(label,key));
targetField.value="purpose";targetLabel.append(targetField);
const reviewLabel=el("label","Reviewed value"),reviewValue=field("text");
reviewLabel.append(reviewValue);
dictation.append(targetLabel,reviewLabel,button("Use reviewed value",()=>{
  const input=$("intake").elements[targetField.value];
  const value=reviewValue.value.trim();
  if(!value) throw Error("Enter the value you heard.");
  if(input.type==="number" && !/^\d+(\.\d+)?$/.test(value)) throw Error("Review the amount or count and enter it in digits. Monetary fields use rupees.");
  if(input.type==="date" && !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw Error("Use the date format YYYY-MM-DD.");
  input.value=value;
  $("intake").closest("details").open=true;
  input.focus();status("Review the loan details before confirming.");
}));
$("transcript").after(dictation);
async function transcribe(form) {
  form.set("language",$("spoken").value);const data=await request(path("/voice"),"POST",form);current(data);proposal=data.proposal_id;
  $("transcript").textContent=data.transcript;reviewValue.value=data.transcript;
  dictation.hidden=false;$("suggest").hidden=false;
}
submit("voice",transcribe);
click("record",async()=>{
  if(recorder?.state==="recording"){recorder.stop();return;}
  const stream=await navigator.mediaDevices.getUserMedia({audio:true});
  try {
    const local=new MediaRecorder(stream,{mimeType:"audio/webm"}),chunks=[],id=app.id;recorder=local;
    local.ondataavailable=e=>chunks.push(e.data);
    local.onstop=async()=>{clearTimeout(timer);stream.getTracks().forEach(t=>t.stop());$("record").textContent="Record voice";
      if(app?.id!==id || $("work").hidden)return;
      const form=new FormData();form.set("file",new Blob(chunks,{type:"audio/webm"}),"voice.webm");
      try{await transcribe(form);status("Review the transcript before confirming.");}catch(e){status(e.message);}
    };
    local.start();const timer=setTimeout(()=>{if(local.state==="recording")local.stop();},115000);$("record").textContent="Stop and transcribe";
  } catch(e){stream.getTracks().forEach(t=>t.stop());throw e;}
});
click("suggest",async()=>{
  const data=await request(path("/voice/"+proposal+"/extract"),"POST",version());current(data);fillIntake(data.fields);
  $("intake").closest("details").open=true;status("Review the proposed loan details and confirm the form.");
});
const themeKey="loansaathi-theme";
const savedTheme=localStorage.getItem(themeKey) || localStorage.getItem("theme");
document.documentElement.classList.toggle("dark",savedTheme==="dark");
$("theme").onclick=()=>{localStorage.setItem(themeKey,document.documentElement.classList.toggle("dark")?"dark":"light");};
window.addEventListener("storage", event => {
  if (event.key === themeKey) document.documentElement.classList.toggle("dark", event.newValue === "dark");
});
try{csrf=(await request("/auth/me")).csrf_token;await home(true);}catch(e){if(!["UNAUTHENTICATED","AUTH_REQUIRED"].includes(e.code))status(e.message);view("auth");}
