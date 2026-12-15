import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { ArrowLeftRight, FileText, LogOut, Settings as SettingsIcon, Users } from 'lucide-react';
import { api, ApiError, errorText, loadAll, type Data } from './lib/api';
import { ErrorText, Field } from './components/ui';
import Entries from './components/Entries';
import Invoices from './components/Invoices';
import Customers from './components/Customers';
import Settings from './components/Settings';

const TABS = [
  ['entries', 'Buchungen', ArrowLeftRight],
  ['invoices', 'Rechnungen', FileText],
  ['customers', 'Kunden', Users],
  ['settings', 'Einstellungen', SettingsIcon],
] as const;
type Tab = (typeof TABS)[number][0];

export interface Toast { text: string; undo?: () => Promise<unknown> }
export interface PageProps { data: Data; reload: () => Promise<void>; notify: (toast: Toast) => void }

const tabFromHash = (): Tab => TABS.find(([id]) => `#${id}` === location.hash)?.[0] ?? 'entries';

export default function App() {
  const [data, setData] = useState<Data | null>(null);
  const [needsLogin, setNeedsLogin] = useState(false);
  const [error, setError] = useState('');
  const [tab, setTab] = useState<Tab>(tabFromHash);
  const [toast, setToast] = useState<Toast | null>(null);
  const timer = useRef<number | undefined>(undefined);

  const reload = useCallback(async () => {
    try {
      setData(await loadAll());
      setNeedsLogin(false);
      setError('');
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) setNeedsLogin(true);
      else setError(errorText(err));
    }
  }, []);

  useEffect(() => {
    reload();
    const onHash = () => setTab(tabFromHash());
    // Beim Zurückkehren zur App den Stand vom anderen Gerät holen.
    const onVisible = () => {
      if (document.visibilityState === 'visible') reload();
    };
    window.addEventListener('hashchange', onHash);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.removeEventListener('hashchange', onHash);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [reload]);

  const notify = useCallback((next: Toast) => {
    setToast(next);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setToast(null), next.undo ? 10000 : 4000);
  }, []);

  if (needsLogin) return <Login onDone={reload} />;
  if (!data) {
    return (
      <div className="grid min-h-dvh place-items-center p-6 text-sm text-stone-400">
        {error ? (
          <div className="space-y-4 text-center">
            <ErrorText>{error}</ErrorText>
            <button className="btn-secondary" onClick={reload}>Erneut versuchen</button>
          </div>
        ) : 'Lädt …'}
      </div>
    );
  }

  const page: PageProps = { data, reload, notify };
  const logout = async () => {
    try {
      await api('POST', '/logout');
      setData(null);
      setNeedsLogin(true);
    } catch (err) {
      notify({ text: errorText(err) });
    }
  };

  return (
    <div className="min-h-dvh text-stone-100">
      <header className="sticky top-0 z-30 border-b border-white/5 bg-[#0a0a0a]/90 pt-[env(safe-area-inset-top)] backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-5xl items-center justify-between px-4 sm:px-6">
          <div className="text-base font-light tracking-wide">Buchhaltung</div>
          <nav className="hidden h-full gap-1 md:flex" aria-label="Bereiche">
            {TABS.map(([id, label, Icon]) => (
              <a
                key={id}
                href={`#${id}`}
                aria-current={tab === id ? 'page' : undefined}
                className={`flex items-center gap-2 border-b-2 px-3.5 text-sm transition-colors ${tab === id ? 'border-stone-100 text-stone-100' : 'border-transparent text-stone-400 hover:text-stone-200'}`}
              >
                <Icon className="h-4 w-4" />{label}
              </a>
            ))}
          </nav>
          <button onClick={logout} aria-label="Abmelden" title="Abmelden" className="-mr-2 rounded-lg p-2.5 text-stone-400 hover:text-stone-100">
            <LogOut className="h-4 w-4" />
          </button>
        </div>
      </header>

      <main className="mx-auto max-w-5xl px-4 pb-32 pt-6 sm:px-6 md:pb-16 md:pt-10">
        {error && <div className="mb-5"><ErrorText>{error}</ErrorText></div>}
        {tab === 'entries' && <Entries {...page} />}
        {tab === 'invoices' && <Invoices {...page} />}
        {tab === 'customers' && <Customers {...page} />}
        {tab === 'settings' && <Settings {...page} />}
      </main>

      <nav aria-label="Bereiche" className="fixed inset-x-0 bottom-0 z-30 grid grid-cols-4 border-t border-white/10 bg-[#0f0e0e] pb-[env(safe-area-inset-bottom)] md:hidden">
        {TABS.map(([id, label, Icon]) => (
          <a
            key={id}
            href={`#${id}`}
            aria-current={tab === id ? 'page' : undefined}
            className={`flex flex-col items-center gap-1 py-2.5 text-[11px] ${tab === id ? 'text-stone-100' : 'text-stone-400'}`}
          >
            <Icon className="h-5 w-5" />{label}
          </a>
        ))}
      </nav>

      {toast && (
        <div role="status" className="fixed inset-x-4 bottom-24 z-40 mx-auto flex max-w-sm items-center justify-between gap-4 rounded-xl bg-stone-100 px-4 py-3 text-sm text-stone-900 shadow-xl md:bottom-8">
          {toast.text}
          {toast.undo && (
            <button
              className="shrink-0 font-semibold underline underline-offset-2"
              onClick={async () => {
                const { undo } = toast;
                setToast(null);
                try {
                  await undo!();
                  await reload();
                } catch (err) {
                  notify({ text: errorText(err) });
                }
              }}
            >
              Rückgängig
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function Login({ onDone }: { onDone: () => Promise<void> }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await api('POST', '/login', { username, password });
      await onDone();
    } catch (err) {
      setError(errorText(err));
    }
    setBusy(false);
  };

  return (
    <main className="grid min-h-dvh place-items-center px-6 text-stone-100">
      <form onSubmit={submit} className="w-full max-w-xs space-y-4">
        <h1 className="mb-6 text-2xl font-light">Buchhaltung</h1>
        <Field label="Benutzername">
          <input className="input" autoComplete="username" autoCapitalize="none" required value={username} onChange={(e) => setUsername(e.target.value)} />
        </Field>
        <Field label="Passwort">
          <input className="input" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
        </Field>
        <ErrorText>{error}</ErrorText>
        <button className="btn-primary w-full" disabled={busy}>Anmelden</button>
      </form>
    </main>
  );
}
