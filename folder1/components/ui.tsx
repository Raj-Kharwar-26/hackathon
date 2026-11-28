'use client';
import type { ReactNode } from 'react';
import { ArrowUpRight, Check, ChevronRight, LoaderCircle, ShieldCheck, Sparkles } from 'lucide-react';
import type { Locale } from '@/lib/types';
export const money=(paise:number,locale:Locale='en',decimals=0)=>new Intl.NumberFormat(locale==='hi'?'hi-IN':'en-IN',{style:'currency',currency:'INR',maximumFractionDigits:decimals,minimumFractionDigits:decimals}).format(paise/100);
export const date=(value:string,locale:Locale='en')=>new Date(value).toLocaleDateString(locale==='hi'?'hi-IN':'en-IN',{day:'numeric',month:'short',year:'numeric'});
export function Button({children,onClick,variant='primary',disabled=false,type='button',className=''}:{children:ReactNode;onClick?:()=>void;variant?:'primary'|'secondary'|'ghost'|'danger';disabled?:boolean;type?:'button'|'submit';className?:string}) { return <button className={`button ${variant} ${className}`} type={type} disabled={disabled} onClick={onClick}>{children}</button>; }
export function Badge({children,tone='blue'}:{children:ReactNode;tone?:'blue'|'green'|'amber'|'gray'}) {return <span className={`badge ${tone}`}>{children}</span>;}
export function SectionTitle({title,description,action}:{title:string;description?:string;action?:ReactNode}) {return <div className="section-title"><div><h2>{title}</h2>{description&&<p>{description}</p>}</div>{action}</div>;}
export function Empty({icon,title,description,action}:{icon:ReactNode;title:string;description:string;action?:ReactNode}) {return <div className="empty"><div className="empty-icon">{icon}</div><h3>{title}</h3><p>{description}</p>{action}</div>;}
export function Loading(){return <div className="loading" role="status"><LoaderCircle className="spin" size={28}/><p>Opening your workspace…</p></div>;}
export function DemoNote({hi=false}:{hi?:boolean}){return <div className="demo-note"><ShieldCheck size={17}/><span>{hi?'केवल डेमो। काल्पनिक डेटा, उदाहरण ऑफ़र और नकली ऋणदाता। कोई वास्तविक पैसा नहीं।':'Demo workspace. Synthetic data, illustrative offers and mock lenders. No real money movement.'}</span></div>;}
export function Brand({compact=false}:{compact?:boolean}) {return <div className="brand"><span className="brand-symbol"><svg viewBox="0 0 28 28" aria-hidden="true"><path d="M6 6v12a4 4 0 0 0 4 4h12M11 17l5-6 4 3 5-7" fill="none" stroke="currentColor" strokeWidth="3.3" strokeLinecap="round" strokeLinejoin="round"/></svg></span>{!compact&&<span>LoanSaathi<span className="brand-ai">AI</span></span>}</div>;}
export { ArrowUpRight, Check, ChevronRight, ShieldCheck, Sparkles };
