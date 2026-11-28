import { randomUUID, randomBytes } from 'node:crypto';
import type { Application, Session } from './types';
export function newApplication(): Application { return {id:randomUUID(),state:'DRAFT',intake:{amount:15000000,purpose:'Inventory purchase',business:'Kirana & grocery',tenure:12,obligations:250000},confirmed:false,consent:null,transactions:[],assessment:null,documents:[],offers:[],selectedOffer:null,decision:null,loanRef:null,audit:[]}; }
type StoredSession = Session & { expires: number };
const globalStore = globalThis as unknown as { loanSaathiSessions?: Map<string,StoredSession> };
export const sessions: Map<string, StoredSession> = globalStore.loanSaathiSessions ||= new Map<string, StoredSession>();
export function createSession() { for(const [key,value] of sessions) if(value.expires<Date.now()) sessions.delete(key); const token=randomBytes(32).toString('hex'); const session:StoredSession={mode:'demo',name:'Ramesh Kumar',csrf:randomBytes(24).toString('hex'),application:newApplication(),expires:Date.now()+86400000}; sessions.set(token,session); return {token,session}; }
export function audit(app:Application,event:string) { app.audit.unshift({event,at:new Date().toISOString()}); }
