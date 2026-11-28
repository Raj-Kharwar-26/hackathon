'use client';
import { createContext, useContext } from 'react';
import type { Locale, Session } from '@/lib/types';
export type WorkspaceContext={session:Session;locale:Locale;t:(en:string,hi:string)=>string;busy:boolean;mutate:(action:string,body?:unknown,method?:string,next?:string)=>Promise<boolean>;go:(screen:string)=>void;notify:(message:string)=>void;refresh:()=>Promise<unknown>};
export const Context=createContext<WorkspaceContext|null>(null);
export function useWorkspace(){const value=useContext(Context);if(!value)throw new Error('Workspace provider missing');return value;}
