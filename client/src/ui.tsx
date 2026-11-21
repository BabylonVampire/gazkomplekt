import { ReactNode, useState } from 'react';
import { fmtDate, fmtMoney, fmtNum, Row } from './api';

// ---------- таблица ----------
export type Col = {
  key: string;
  title: string;
  type?: 'money' | 'date' | 'bool' | 'num';
  render?: (r: Row) => ReactNode;
  total?: boolean; // суммировать в итоговой строке
};

export function cell(c: Col, r: Row): ReactNode {
  if (c.render) return c.render(r);
  const v = r[c.key];
  if (v == null || v === '') return '';
  switch (c.type) {
    case 'money': return fmtMoney(v);
    case 'date': return fmtDate(v);
    case 'bool': return v ? 'да' : 'нет';
    case 'num': return fmtNum(v);
    default: return String(v);
  }
}

export function Table({ cols, rows, idKey, selected, onSelect, onOpen }: {
  cols: Col[]; rows: Row[]; idKey?: string; selected?: unknown;
  onSelect?: (r: Row) => void; onOpen?: (r: Row) => void;
}) {
  const totals = cols.some((c) => c.total) && rows.length > 0;
  return (
    <div className="table-wrap">
      <table>
        <thead><tr>{cols.map((c) => <th key={c.key} className={c.type && c.type !== 'date' && c.type !== 'bool' ? 'num' : ''}>{c.title}</th>)}</tr></thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={idKey ? r[idKey] : i} className={idKey && r[idKey] === selected ? 'selected' : ''}
                onClick={() => onSelect?.(r)} onDoubleClick={() => onOpen?.(r)}>
              {cols.map((c) => <td key={c.key} className={c.type && c.type !== 'date' && c.type !== 'bool' ? 'num' : ''}>{cell(c, r)}</td>)}
            </tr>
          ))}
          {rows.length === 0 && <tr><td colSpan={cols.length} className="empty">Нет данных</td></tr>}
        </tbody>
        {totals && (
          <tfoot><tr>{cols.map((c, i) => (
            <td key={c.key} className={c.total ? 'num' : ''}>
              {c.total ? cell(c, { [c.key]: rows.reduce((s, r) => s + (Number(r[c.key]) || 0), 0) }) : i === 0 ? 'Итого' : ''}
            </td>))}</tr></tfoot>
        )}
      </table>
    </div>
  );
}

// ---------- форма в модальном окне ----------
export type Field = {
  key: string;
  label: string;
  type?: 'text' | 'number' | 'date' | 'checkbox' | 'select' | 'textarea';
  options?: { value: string | number; label: string }[]; // для select
  list?: string[];                                         // подсказки (справочник) для text
  hint?: string;
  section?: string; // заголовок группы полей перед этим полем
};

export function FormDialog({ title, fields, initial, onSave, onClose }: {
  title: string; fields: Field[]; initial: Row;
  onSave: (values: Row) => Promise<unknown>; onClose: () => void;
}) {
  const [values, setValues] = useState<Row>(initial);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k: string, v: unknown) => { setValues({ ...values, [k]: v }); setError(''); };
  const save = async () => {
    setBusy(true);
    try { await onSave(values); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <Modal title={title} onClose={onClose}>
      <div className="form">
        {fields.map((f) => (
          <div key={f.key} className="field-wrap">
            {f.section && <h3>{f.section}</h3>}
            <label className={f.type === 'checkbox' ? 'check' : 'field'}>
              <span>{f.label}</span>
              <Input f={f} value={values[f.key]} onChange={(v) => set(f.key, v)} />
              {f.hint && <small>{f.hint}</small>}
            </label>
          </div>
        ))}
      </div>
      {error && <p className="error">{error}</p>}
      <div className="actions">
        <button onClick={onClose}>Отмена</button>
        <button className="primary" onClick={save} disabled={busy}>Сохранить</button>
      </div>
    </Modal>
  );
}

function Input({ f, value, onChange }: { f: Field; value: any; onChange: (v: unknown) => void }) {
  if (f.type === 'checkbox') return <input type="checkbox" checked={!!value} onChange={(e) => onChange(e.target.checked)} />;
  if (f.type === 'select') {
    return (
      <select value={value ?? ''} onChange={(e) => onChange(e.target.value)}>
        <option value="">— выберите —</option>
        {f.options!.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    );
  }
  if (f.type === 'textarea') return <textarea rows={2} value={value ?? ''} onChange={(e) => onChange(e.target.value)} />;
  const listId = f.list ? `list-${f.key}` : undefined;
  return (
    <>
      <input type={f.type ?? 'text'} value={value ?? ''} list={listId} step="any" autoComplete="off"
             onChange={(e) => onChange(e.target.value)} />
      {f.list && <datalist id={listId}>{f.list.map((v) => <option key={v} value={v} />)}</datalist>}
    </>
  );
}

export function Modal({ title, children, onClose }: { title: string; children: ReactNode; onClose: () => void }) {
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" role="dialog" aria-label={title} onKeyDown={(e) => e.key === 'Escape' && onClose()}>
        <h2>{title}</h2>
        {children}
      </div>
    </div>
  );
}
