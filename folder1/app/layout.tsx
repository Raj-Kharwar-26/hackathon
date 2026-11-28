import type { Metadata } from 'next';
import './globals.css';
import './themes.css';
export const metadata: Metadata = { title: 'LoanSaathi AI | Your business, moving forward', description: 'A bilingual, synthetic-data lending journey for small merchants. Understand cash flow, compare mock offers and plan repayments.' };
const themeScript = `try { document.documentElement.dataset.theme = localStorage.getItem('loansaathi-theme') === 'dark' ? 'dark' : 'light'; } catch { document.documentElement.dataset.theme = 'light'; }`;
export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) { return <html lang="en" suppressHydrationWarning><head><script dangerouslySetInnerHTML={{ __html: themeScript }}/></head><body>{children}</body></html>; }
