'use client';

import { Moon, Sun } from 'lucide-react';

export function ThemeToggle({ locale = 'en' }: { locale?: 'en' | 'hi' }) {
  function toggle() {
    const theme = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = theme;
    try { localStorage.setItem('loansaathi-theme', theme); } catch { /* Works for this visit if storage is unavailable. */ }
  }

  return <button type="button" className="icon-button theme-toggle" onClick={toggle}>
    <span className="theme-to-dark"><Moon size={19}/><span className="sr-only">{locale === 'hi' ? 'डार्क थीम चालू करें' : 'Switch to dark theme'}</span></span>
    <span className="theme-to-light"><Sun size={19}/><span className="sr-only">{locale === 'hi' ? 'लाइट थीम चालू करें' : 'Switch to light theme'}</span></span>
  </button>;
}
