export type Row = Record<string, any>;

export interface Meta {
  db: string;
  refs: Record<string, string[]>;
  settings: { key: string; value: number; title: string }[];
  methods: Record<string, string>;
}

/** Запрос к API; при ошибке бросает Error с сообщением сервера. */
export async function api<T = any>(method: string, url: string, body?: unknown): Promise<T> {
  const res = await fetch('/api/' + url, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(Array.isArray(data.message) ? data.message.join('; ') : data.message ?? res.statusText);
  return data as T;
}

export const qs = (o: Record<string, unknown>) =>
  new URLSearchParams(Object.entries(o).filter(([, v]) => v !== '' && v != null && v !== false).map(([k, v]) => [k, String(v)])).toString();

// ---------- форматирование ----------
export const fmtDate = (s?: string | null) => (s ? s.split('-').reverse().join('.') : '');
export const fmtMoney = (n?: number | null) =>
  n == null ? '' : n.toLocaleString('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const fmtNum = (n?: number | null) => (n == null ? '' : n.toLocaleString('ru-RU', { maximumFractionDigits: 3 }));
export const today = () => {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};
export const aptLabel = (a: Row) =>
  `${a.account} — ${a.last_name} ${a.first_name?.[0] ?? ''}. — ${a.address}, кв. ${a.flat}`;
