import { useCallback, useEffect, useState } from 'react';
import { api, Meta } from './api';
import { Apartments, Buildings, Inspections, Readings, Reports, Settings } from './tabs';

const TABS = [
  ['readings', 'Показания и оплата'],
  ['apartments', 'Абоненты'],
  ['buildings', 'Дома'],
  ['inspections', 'Осмотры'],
  ['reports', 'Отчёты'],
  ['settings', 'Тарифы'],
] as const;
type TabId = (typeof TABS)[number][0];

export type Ctx = { meta: Meta; reloadMeta: () => void; notify: (text: string, error?: boolean) => void };

export default function App() {
  const [tab, setTab] = useState<TabId>('readings');
  const [meta, setMeta] = useState<Meta | null>(null);
  const [status, setStatus] = useState<{ text: string; error?: boolean }>({ text: '' });

  const notify = useCallback((text: string, error = false) => setStatus({ text, error }), []);
  const reloadMeta = useCallback(() => { api<Meta>('GET', 'meta').then(setMeta).catch((e) => notify(e.message, true)); }, [notify]);
  useEffect(reloadMeta, [reloadMeta]);

  if (!meta) return <div className="app"><p>{status.error ? status.text : 'Загрузка…'}</p></div>;
  const ctx: Ctx = { meta, reloadMeta, notify };
  return (
    <div className="app">
      <header>
        <strong>Газкомплект</strong>
        <nav>
          {TABS.map(([id, title]) => (
            <button key={id} className={tab === id ? 'tab active' : 'tab'} onClick={() => { setTab(id); notify(''); }}>{title}</button>
          ))}
        </nav>
      </header>
      <main>
        {tab === 'readings' && <Readings ctx={ctx} />}
        {tab === 'apartments' && <Apartments ctx={ctx} />}
        {tab === 'buildings' && <Buildings ctx={ctx} />}
        {tab === 'inspections' && <Inspections ctx={ctx} />}
        {tab === 'reports' && <Reports ctx={ctx} />}
        {tab === 'settings' && <Settings ctx={ctx} />}
      </main>
      <footer>
        <span className={status.error ? 'error' : 'ok'}>{status.text}</span>
        <span className="muted">БД: {meta.db}</span>
      </footer>
    </div>
  );
}
