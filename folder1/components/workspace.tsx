'use client';

import { useEffect, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { QueryClient, QueryClientProvider, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Bell,
  ChartNoAxesCombined,
  CircleHelp,
  ClipboardList,
  FileCheck2,
  HandCoins,
  LayoutDashboard,
  LogOut,
  Menu,
  MessageCircle,
  Search,
  ShieldCheck,
  Wallet,
  X,
  ChevronDown,
  CheckCheck,
} from 'lucide-react';
import { ApiError, request } from '@/lib/api';
import { realApiBase } from '@/lib/real-api';
import { fetchRealSession, mutateReal } from '@/lib/real-adapter';

import { AccountEntry } from './account-entry';
import type { Locale, Session } from '@/lib/types';
import { Context } from './context';
import { ThemeToggle } from './theme-toggle';
import { Brand, Button, Loading, Badge, DemoNote } from './ui';
import { Dashboard } from './dashboard';
import { ReadinessGuide, MerchantScreening } from './readiness-guide';
import { readinessHeadline } from '@/lib/readiness-status';
import { ChatScreen, ConsentScreen, CashflowScreen } from './journey';
import { StatementReview, StatementUpload } from './cashflow-integration';
import { DocumentsScreen, OffersScreen, DecisionScreen, RepaymentScreen } from './lending';

const nav = [
  { id: 'dashboard', en: 'Overview', hi: 'सारांश', icon: LayoutDashboard },
  { id: 'chat', en: 'My application', hi: 'मेरा आवेदन', icon: ClipboardList },
  { id: 'cashflow', en: 'Cash flow', hi: 'नकदी प्रवाह', icon: ChartNoAxesCombined },
  { id: 'documents', en: 'Documents', hi: 'दस्तावेज़', icon: FileCheck2 },
  { id: 'offers', en: 'Loan offers', hi: 'लोन ऑफ़र', icon: HandCoins },
  { id: 'repayment', en: 'Repayments', hi: 'किस्तें', icon: Wallet },
];

export function Workspace() {
  const [client] = useState(
    () =>
      new QueryClient({
        defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
      })
  );
  return (
    <QueryClientProvider client={client}>
      <WorkspaceInner />
    </QueryClientProvider>
  );
}

function WorkspaceInner() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const pathname = usePathname();
  const [locale, setLocale] = useState<Locale>('en');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [toast, setToast] = useState('');
  const [mobile, setMobile] = useState(false);
  const [panel, setPanel] = useState<'help' | 'notifications' | 'search' | null>(null);
  const [mode, setMode] = useState<'demo' | 'real'>('demo');
  const [search, setSearch] = useState('');

  const query = useQuery({
    queryKey: ['session'],
    queryFn: async (): Promise<Session | null> => {
      const real = fetchRealSession;
      const demo = () => request<Session>('auth/me');
      const preference = localStorage.getItem('loansaathi_active_mode');
      try {
        if (preference === 'real') return await real();
        if (preference === 'demo') return await demo();
        try { return await demo(); }
        catch (error) {
          if (!(error instanceof ApiError && error.status === 401)) throw error;
          return await real();
        }
      } catch (error) {
        if (error instanceof ApiError && error.status === 401) return null;
        throw error;
      }
    },
  });

  const session = query.data;
  const sessionError = query.error instanceof Error ? query.error.message : "";
  const t = (en: string, hi: string) => (locale === 'hi' ? hi : en);

  useEffect(() => {
    if (new URLSearchParams(window.location.search).get('mode') === 'account') {
      setMode('real');
    }
  }, [pathname]);

  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);

  useEffect(() => {
    setError('');
    setMobile(false);
    setPanel(null);
  }, [pathname]);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(''), 4500);
    return () => clearTimeout(timer);
  }, [toast]);

  const screen = pathname === '/' ? 'dashboard' : pathname.split('/').filter(Boolean).at(-1) || 'dashboard';

  function go(target: string) {
    if (!session) return;
    setError('');
    if (target === 'dashboard') router.push('/dashboard');
    else if (target === 'repayment') router.push(`/loans/${session.application.loanRef || 'pending'}/repayment`);
    else router.push(`/applications/${session.application.id || 'current'}/${target}`);
  }

  async function enterDemo() {
    setBusy(true);
    setError('');
    try {
      if (typeof window !== 'undefined') {
        localStorage.setItem('loansaathi_active_mode', 'demo');
      }
      await request('auth/demo', { method: 'POST', body: {} });
      queryClient.setQueryData(['session'], null);
      await queryClient.invalidateQueries({ queryKey: ['session'] });
      await query.refetch();
      router.push('/dashboard');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function enterReal() {
    localStorage.setItem('loansaathi_active_mode', 'real');
    const result = await query.refetch({ throwOnError: true });
    if (result.data?.mode !== 'real') throw new Error(t('Your session expired. Sign in again.', 'सत्र समाप्त हो गया। फिर से साइन इन करें।'));
    router.push('/dashboard');
  }

  async function mutate(action: string, body?: unknown, method = 'POST', next?: string) {
    if (!session || busy) return false;
    setBusy(true);
    setError('');
    try {
      if (session.mode === 'real') {
        await mutateReal(session.application.id, action, body, session.csrf, session.application.version || 1, method);
      } else {
        await request(`applications/${session.application.id}/${action}`, { method, body, csrf: session.csrf });
      }
      await query.refetch();
      if (next) go(next);
      return true;
    } catch (e) {
      setError(e instanceof ApiError ? [e.message, ...e.details].join(' ') : (e as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function logout() {
    if (!session) return;
    setBusy(true);
    setError('');
    try {
      const real = session.mode === 'real';
      await request('auth/logout', { method: 'POST', body: {}, csrf: session.csrf,
        baseUrl: real ? realApiBase : undefined });
      queryClient.setQueryData(['session'], null);
      router.push(real ? '/login?mode=account' : '/login');
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Unable to sign out.');
    } finally {
      setBusy(false);
    }
  }

  if (query.isPending) return <Loading />;

  if (!session || screen === 'login') {
    return (
      <div className="login-page">
        <div className="login-story">
          <Brand />
          <div>
            <Badge>Built for small businesses</Badge>
            <h1>
              A little guidance.
              <br />
              A bigger tomorrow.
            </h1>
            <p>Understand your business, find your next step, and move forward with confidence.</p>
            <div className="shop-illustration">
              <div className="shop-roof">
                <i /><i /><i /><i /><i />
              </div>
              <div className="shop-sign">रमेश किराना स्टोर</div>
              <div className="shop-windows">
                <span>▥</span><span>▥</span><div />
              </div>
              <div className="shop-ground" />
            </div>
          </div>
          <p className="small">Made for the people who keep India moving.</p>
        </div>
        <main className="login-form">
          <header className="login-preferences">
            <ThemeToggle locale={locale} />
            <select aria-label="Language" value={locale} onChange={(e) => setLocale(e.target.value as Locale)}>
              <option value="en">English</option>
              <option value="hi">हिन्दी</option>
            </select>
          </header>
          <div className="entry-content">
            <span className="assistant-orb">
              <MessageCircle size={28} />
            </span>
            <h2>{t('Welcome to LoanSaathi', 'LoanSaathi में आपका स्वागत है')}</h2>
            <div className="entry-modes" role="group" aria-label={t('Workspace', 'कार्यक्षेत्र')}>
              <button
                type="button"
                aria-pressed={mode === 'demo'}
                onClick={() => {
                  setMode('demo');
                  if (typeof window !== 'undefined') localStorage.setItem('loansaathi_active_mode', 'demo');
                  setError('');
                }}
              >
                {t('Explore demo', 'डेमो देखें')}
              </button>
              <button
                type="button"
                aria-pressed={mode === 'real'}
                onClick={() => {
                  setMode('real');
                  if (typeof window !== 'undefined') localStorage.setItem('loansaathi_active_mode', 'real');
                  setError('');
                }}
              >
                {t('My account', 'मेरा खाता')}
              </button>
            </div>
            {mode === 'real' ? (
              <>
                <p>
                  {t(
                    'Sign in to review statements, project EMI payments and resume your application.',
                    'स्टेटमेंट की जाँच, किस्त अनुमान और अपना आवेदन जारी रखने के लिए साइन इन करें।'
                  )}
                </p>
                {sessionError && <p className="error" role="alert">{sessionError}</p>}
                <AccountEntry locale={locale} onSuccess={enterReal} />
              </>
            ) : (
              <>
                <div className="demo-profile">
                  <span className="avatar">RK</span>
                  <div>
                    <strong>Ramesh Kumar</strong>
                    <span>{t('Ramesh Kirana Store · Fictional merchant', 'रमेश किराना स्टोर · काल्पनिक व्यापारी')}</span>
                  </div>
                </div>
                {error && <div className="error" role="alert">{error}</div>}
                <Button disabled={busy} onClick={enterDemo}>
                  {busy ? t('Opening workspace…', 'खुल रहा है…') : t('Explore the demo', 'डेमो शुरू करें')}
                </Button>
                <DemoNote hi={locale === 'hi'} />
              </>
            )}
          </div>
        </main>
      </div>
    );
  }

  const navTitle = nav.find((n) => n.id === screen);
  const title = navTitle
    ? locale === 'hi'
      ? navTitle.hi
      : navTitle.en
    : screen === 'saathi'
      ? t('Talk to Saathi', 'साथी से बात करें')
    : screen === 'consent'
      ? t('Data & consent', 'डेटा और सहमति')
      : screen === 'decision'
        ? t('Lender decision', 'ऋणदाता का निर्णय')
        : t('Overview', 'सारांश');

  const initials = session.name
    ? session.name
      .split(' ')
      .map((w) => w[0])
      .join('')
      .slice(0, 2)
      .toUpperCase()
    : 'RK';

  return (
    <Context.Provider
      value={{
        session,
        locale,
        t,
        busy,
        mutate,
        go,
        notify: setToast,
        refresh: query.refetch,
      }}
    >
      <div className="app-shell">
        {mobile && <button className="sidebar-scrim" aria-label="Close navigation" onClick={() => setMobile(false)} />}
        <aside className={`sidebar ${mobile ? 'is-open' : ''}`}>
          <Brand />
          <div className="workspace-label">{t('Merchant workspace', 'व्यापारी कार्यक्षेत्र')}</div>
          <nav aria-label="Main navigation">
            {nav.map((item) => (
              <button
                key={item.id}
                className={`nav-item ${screen === item.id || (item.id === 'chat' && ['consent', 'decision'].includes(screen)) ? 'active' : ''
                  }`}
                onClick={() => go(item.id)}
              >
                <item.icon size={20} />
                <span>{locale === 'hi' ? item.hi : item.en}</span>
                {item.id === 'offers' && session.application.offers.length > 0 && (
                  <span className="nav-count">{session.application.offers.length}</span>
                )}
              </button>
            ))}
          </nav>
          <div className="sidebar-bottom">
            <div className="support-card">
              <span className="support-icon">
                <MessageCircle size={23} />
              </span>
              <h3>{t('A saathi at every step', 'हर कदम पर एक साथी')}</h3>
              <p>
                {t(
                  'A little clarity goes a long way. We’re here to help.',
                  'सही जानकारी से रास्ता आसान होता है। हम आपके साथ हैं।'
                )}
              </p>
              <button onClick={() => session.mode === 'real' ? go('saathi') : setPanel('help')}>
                {t('Talk to Saathi', 'साथी से बात करें')}
                <MessageCircle size={16} />
              </button>
            </div>
            <button className="nav-item" onClick={() => session.mode === 'real' ? go('saathi') : setPanel('help')}>
              <CircleHelp size={20} />
              {t('Help & support', 'सहायता')}
            </button>
            <button
              className="profile"
              onClick={logout}
              disabled={busy}
              aria-label={session.mode === 'real' ? 'Sign out' : 'Sign out of demo'}
            >
              <span className="avatar">{initials}</span>
              <span>
                <strong>{session.name}</strong>
                <small>
                  {session.mode === 'real' ? t('Sign out', 'साइन आउट') : t('Sign out of demo', 'डेमो से बाहर निकलें')}
                </small>
              </span>
              <LogOut size={17} />
            </button>
          </div>
        </aside>

        <div className="main-shell">
          <header className="topbar">
            <div className="topbar-title">
              <button className="icon-button mobile-menu" onClick={() => setMobile(true)} aria-label="Open navigation">
                <Menu />
              </button>
              <span>{title}</span>
              <span className="top-divider" />
              <Badge tone={session.mode === 'real' ? 'green' : 'amber'}>
                {session.mode === 'real' ? t('Live account', 'सक्रिय खाता') : t('Demo mode', 'डेमो मोड')}
              </Badge>
            </div>
            <div className="topbar-actions">
              <ThemeToggle locale={locale} />
              <button className="icon-button search-button" aria-label="Search pages" onClick={() => setPanel('search')}>
                <Search size={20} />
              </button>
              <div className="language-select">
                <span>अ</span>
                <select aria-label="Language" value={locale} onChange={(e) => setLocale(e.target.value as Locale)}>
                  <option value="en">English</option>
                  <option value="hi">हिन्दी</option>
                </select>
                <ChevronDown size={13} />
              </div>
              <button className="icon-button notification-button" aria-label="Open notifications" onClick={() => setPanel('notifications')}>
                <Bell size={20} />
                {session.application.audit.length > 0 && <i />}
              </button>
              <span className="avatar small-avatar">{initials}</span>
              <button
                type="button"
                className="button secondary logout-topbar-btn"
                onClick={logout}
                disabled={busy}
                title={session.mode === 'real' ? t('Sign out of your account', 'खाते से साइन आउट करें') : t('Exit demo mode', 'डेमो मोड से बाहर निकलें')}
              >
                <LogOut size={14} />
                <span>{session.mode === 'real' ? t('Sign out', 'साइन आउट') : t('Exit demo', 'डेमो से निकलें')}</span>
              </button>
            </div>
          </header>

          <main id="main-content" className="main-content">
            <div className="page-heading">
              <div>
                <div className="greeting-date">
                  {session.mode === 'real'
                    ? new Date().toLocaleDateString(locale === 'hi' ? 'hi-IN' : 'en-IN', {
                      weekday: 'long',
                      year: 'numeric',
                      month: 'long',
                      day: 'numeric',
                    })
                    : t('Friday, 27 November 2026 · Demo date', 'शुक्रवार, 27 नवंबर 2026 · डेमो तारीख')}
                </div>
                <h1>
                  {screen === 'dashboard'
                    ? session.mode === 'real'
                      ? `${t('Namaste', 'नमस्ते')}, ${session.name}`
                      : t('Namaste, Ramesh', 'नमस्ते, रमेश')
                    : title}
                  <span className={screen === 'dashboard' ? 'greeting-wave' : 'hidden'}>☀</span>
                </h1>
                <p>
                  {screen === 'dashboard'
                    ? t(
                      'Every small step is a big step for your business.',
                      'हर छोटा कदम आपके कारोबार के लिए बड़ा कदम है।'
                    )
                    : t('Your next step, with a little more clarity.', 'आपका अगला कदम, थोड़ी और स्पष्टता के साथ।')}
                </p>
              </div>
              <span className="business-chip">
                <span className="shop-mini">▤</span>
                <span>
                  {session.application.intake.business || 'My Store'}
                  <small>
                    {session.mode === 'real'
                      ? session.email || t('Verified merchant', 'सत्यापित व्यापारी')
                      : t('Kirana & grocery', 'किराना और ग्रॉसरी')}
                  </small>
                </span>
              </span>
            </div>

            {error && (
              <div className="error error-summary" role="alert">
                <span>{error}</span>
                <button className="icon-button" aria-label="Dismiss error" onClick={() => setError('')}>
                  <X size={18} />
                </button>
              </div>
            )}

            {screen === 'dashboard' ? (
              <Dashboard />
            ) : ['documents','offers','repayment'].includes(screen) && !session.application.loanRef &&
              (session.application.decision?.status === 'DECLINED' || session.application.decision?.status === 'REVIEW_REQUIRED') ? (
              <DecisionScreen />
            ) : ['documents','offers','repayment'].includes(screen) && session.application.screeningOutcome &&
              session.application.screeningOutcome !== 'MEETS_CHECKED_CRITERIA' ? (
              <MerchantScreening />
            ) : ['documents','offers','repayment'].includes(screen) && !session.application.loanRef &&
              session.application.assessment && (session.application.assessment.score ?? 0) < 75 ? (
              <><section className="panel"><h2>{readinessHeadline(session.application.assessment.score,t)}</h2>
                <p>{session.application.assessment.score == null
                  ? t('Complete your statement history to get a readiness score.', 'तैयारी का स्कोर पाने के लिए स्टेटमेंट का इतिहास पूरा करें।')
                  : t(`Your score is ${session.application.assessment.score}/100. A score of 75 is required to continue.`,
                      `आपका स्कोर ${session.application.assessment.score}/100 है। आगे बढ़ने के लिए 75 अंक चाहिए।`)}</p>
                <Button onClick={()=>go('cashflow')}>{t('Check findings and update cash flow','कारण देखें और नकदी प्रवाह अपडेट करें')}</Button>
              </section><ReadinessGuide/></>
            ) : ['chat','saathi'].includes(screen) ? (
              <ChatScreen />
            ) : session.application.assessment && (session.application.assessment.score ?? 0) >= 75 && !session.application.loanRef && screen === 'cashflow' ? (
              <CashflowScreen />
            ) : screen === 'chat' || screen === 'saathi' ? (
              <ChatScreen />
            ) : screen === 'consent' ? (
              <ConsentScreen />
            ) : screen === 'cashflow' ? (
              <CashflowScreen />
            ) : screen === 'documents' ? (
              <DocumentsScreen />
            ) : screen === 'offers' ? (
              <OffersScreen />
            ) : screen === 'decision' ? (
              <DecisionScreen />
            ) : screen === 'repayment' ? (
              <RepaymentScreen />
            ) : (
              <div className="panel">
                <h2>Page not found</h2>
                <Button onClick={() => go('dashboard')}>Back to overview</Button>
              </div>
            )}

            <footer>
              {session.mode === 'demo' && <DemoNote hi={locale === 'hi'} />}
              <span>
                LoanSaathi AI <span className="footer-dot">•</span>{' '}
                {t('Built with care for your business', 'आपके कारोबार के लिए बनाया गया')}
              </span>
            </footer>
          </main>
        </div>

        {toast && (
          <div className="toast" role="status">
            <CheckCheck size={20} />
            {toast}
          </div>
        )}

        {panel && (
          <div className="modal-backdrop" onClick={() => setPanel(null)}>
            <section
              className="dialog"
              role="dialog"
              aria-modal="true"
              aria-label={panel}
              onClick={(e) => e.stopPropagation()}
              onKeyDown={(e) => {
                if (e.key === 'Escape') setPanel(null);
              }}
            >
              <button autoFocus className="icon-button dialog-close" aria-label="Close dialog" onClick={() => setPanel(null)}>
                <X />
              </button>
              {panel === 'help' ? (
                <>
                  <span className="assistant-orb">
                    <MessageCircle />
                  </span>
                  <h2>{t('A little help from Saathi', 'साथी से थोड़ी मदद')}</h2>
                  <p>
                    {t(
                      'This companion explains the journey using guidance rules. It does not disburse money directly.',
                      'यह साथी तय नियमों से प्रक्रिया समझाता है। यह सीधे पैसे ट्रांसफर नहीं करता।'
                    )}
                  </p>
                  {[
                    [
                      'Will I get a real loan?',
                      'क्या मुझे वास्तविक लोन मिलेगा?',
                      'LoanSaathi conducts cash-flow screening. Final underwriting and disbursals are executed by partner institutions.',
                      'LoanSaathi नकदी प्रवाह की जाँच करता है। अंतिम मंज़ूरी सहयोगी वित्तीय संस्थानों द्वारा दी जाती है।',
                    ],
                    [
                      'What does readiness mean?',
                      'तैयारी का क्या अर्थ है?',
                      'An indicative assessment of your confirmed cash flow. It shows how sustainably your business can service EMI obligations.',
                      'आपके नकदी प्रवाह का संकेतक आकलन। यह दर्शाता है कि आपका कारोबार कितनी आसानी से किस्तों का भुगतान कर सकता है।',
                    ],
                    [
                      'Where does my data go?',
                      'मेरा डेटा कहाँ जाता है?',
                      'Encrypted and processed under DPDP Act principles. You can withdraw consent anytime to erase uploads.',
                      'डेटा सुरक्षा नियमों के तहत सुरक्षित। सहमति वापस लेने पर डेटा मिटा दिया जाता है।',
                    ],
                  ].map(([en, hi, a, b]) => (
                    <details key={en}>
                      <summary>{t(en, hi)}</summary>
                      <p>{t(a, b)}</p>
                    </details>
                  ))}
                  <Button
                    onClick={() => {
                      setPanel(null);
                      go('chat');
                    }}
                  >
                    {t('Open application assistant', 'आवेदन सहायक खोलें')}
                  </Button>
                </>
              ) : panel === 'notifications' ? (
                <>
                  <h2>{t('Workspace activity', 'कार्य क्षेत्र की गतिविधि')}</h2>
                  {session.application.audit.length ? (
                    session.application.audit.slice(0, 8).map((a, i) => (
                      <div className="activity" key={i}>
                        <ShieldCheck size={18} />
                        <div>
                          <strong>{a.event}</strong>
                          <small>{new Date(a.at).toLocaleTimeString()}</small>
                        </div>
                      </div>
                    ))
                  ) : (
                    <p>{t('No updates yet. Start your application to see your progress here.', 'अभी कोई अपडेट नहीं। आवेदन शुरू करें।')}</p>
                  )}
                </>
              ) : (
                <>
                  <h2>{t('Find a page', 'पेज खोजें')}</h2>
                  <label className="field">
                    {t('Search your workspace', 'अपने कार्यक्षेत्र में खोजें')}
                    <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Cash flow, documents, offers…" />
                  </label>
                  <div className="search-results">
                    {nav
                      .filter((n) => (n.en + n.hi).toLowerCase().includes(search.toLowerCase()))
                      .map((n) => (
                        <button
                          key={n.id}
                          onClick={() => {
                            go(n.id);
                            setPanel(null);
                          }}
                        >
                          <n.icon size={20} />
                          {locale === 'hi' ? n.hi : n.en}
                        </button>
                      ))}
                  </div>
                </>
              )}
            </section>
          </div>
        )}
      </div>
    </Context.Provider>
  );
}
