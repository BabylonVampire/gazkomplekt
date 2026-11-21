import { useCallback, useEffect, useState } from 'react';
import type { Ctx } from './App';
import { api, aptLabel, fmtDate, qs, Row, today } from './api';
import { Col, Field, FormDialog, Table } from './ui';

/** Загрузка списка с сервера; reload() перечитывает его после изменений. */
function useList(url: string, ctx: Ctx) {
  const [rows, setRows] = useState<Row[]>([]);
  const reload = useCallback(() => {
    api<Row[]>('GET', url).then(setRows).catch((e) => ctx.notify(e.message, true));
  }, [url]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(reload, [reload]);
  return { rows, reload };
}

type Dialog = { title: string; initial: Row; save: (v: Row) => Promise<unknown>; fields?: Field[] } | null;

/** Общая обвязка вкладки: выбранная строка, окно формы, удаление с подтверждением. */
function useCrud(ctx: Ctx, reload: () => void) {
  const [selected, setSelected] = useState<Row | null>(null);
  const [dialog, setDialog] = useState<Dialog>(null);
  const need = () => { ctx.notify('Выберите строку в таблице', true); return null; };
  const run = async (action: () => Promise<unknown>, done: string) => {
    try { await action(); ctx.notify(done); reload(); ctx.reloadMeta(); } catch (e) { ctx.notify((e as Error).message, true); }
  };
  const remove = (url: string, question: string) => {
    if (!selected) return need();
    if (confirm(question)) run(() => api('DELETE', url), 'Удалено').then(() => setSelected(null));
  };
  /** Открывает форму; save может вернуть строку — она будет показана в строке состояния. */
  const open = (title: string, initial: Row, save: (v: Row) => Promise<unknown>, fields?: Field[]) =>
    setDialog({ title, initial, fields, save: async (v) => {
      const r = await save(v); setDialog(null); reload(); ctx.reloadMeta(); ctx.notify(typeof r === 'string' ? r : 'Сохранено');
    } });
  const form = (fields: Field[]) =>
    dialog && <FormDialog title={dialog.title} fields={dialog.fields ?? fields} initial={dialog.initial} onSave={dialog.save} onClose={() => setDialog(null)} />;
  return { selected, setSelected, need, run, remove, open, form };
}

// ======================= ПОКАЗАНИЯ И ОПЛАТА =======================
export function Readings({ ctx }: { ctx: Ctx }) {
  const [filter, setFilter] = useState({ period: '', apartment_id: '', unpaid: false });
  const { rows, reload } = useList('readings?' + qs(filter), ctx);
  const apts = useList('apartments', ctx).rows;
  const crud = useCrud(ctx, reload);
  const sel = crud.selected;
  const aptOptions = apts.map((a) => ({ value: a.apartment_id, label: aptLabel(a) }));

  const cols: Col[] = [
    { key: 'period', title: 'Месяц' }, { key: 'account', title: 'Л/с' }, { key: 'tenant', title: 'Абонент' },
    { key: 'address', title: 'Адрес', render: (r) => `${r.address}, кв. ${r.flat}` },
    { key: 'date_view', title: 'Дата показаний', type: 'date' }, { key: 'meter', title: 'Счётчик' },
    { key: 'result', title: 'Показания', type: 'num' }, { key: 'consumption', title: 'Расход, м³', type: 'num', total: true },
    { key: 'method', title: 'Расчёт', render: (r) => <span title={ctx.meta.methods[r.method]}>
      {{ meter: 'счётчик', norm: 'норматив', norm_expired: 'норматив*' }[r.method as string]}</span> },
    { key: 'tariff', title: 'Тариф', type: 'money' }, { key: 'pay_month', title: 'Плата, руб.', type: 'money', total: true },
    { key: 'paid_date', title: 'Оплачено', render: (r) => (r.paid_date ? fmtDate(r.paid_date) : <span className="error">не оплачено</span>) },
  ];
  const fields: Field[] = [
    { key: 'apartment_id', label: 'Абонент', type: 'select', options: aptOptions },
    { key: 'date_view', label: 'Дата снятия показаний', type: 'date' },
    { key: 'result', label: 'Показания счётчика, м³', type: 'number', hint: 'Если счётчика нет или истёк срок поверки — плата считается по нормативу' },
  ];
  const editFields = fields.slice(1);
  const pay = () => {
    if (!sel) return crud.need();
    const date = prompt('Дата оплаты через Сбербанк (ГГГГ-ММ-ДД):', today());
    if (date) crud.run(() => api('POST', `readings/${sel.reading_id}/pay`, { paid_date: date }), `Оплата за ${sel.period} принята`);
  };

  return (
    <section>
      <div className="toolbar">
        <label>Месяц <input type="month" value={filter.period} onChange={(e) => setFilter({ ...filter, period: e.target.value })} /></label>
        <label>Абонент <select value={filter.apartment_id} onChange={(e) => setFilter({ ...filter, apartment_id: e.target.value })}>
          <option value="">все</option>{aptOptions.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select></label>
        <label className="check"><input type="checkbox" checked={filter.unpaid} onChange={(e) => setFilter({ ...filter, unpaid: e.target.checked })} /> только неоплаченные</label>
      </div>
      <div className="toolbar">
        <button className="primary" onClick={() => crud.open('Ввод показаний', { date_view: today(), apartment_id: filter.apartment_id },
          async (v) => (await api('POST', 'readings', v)).message)}>Ввести показания</button>
        <button onClick={() => (sel ? crud.open(`Исправление показаний: ${sel.tenant}, ${sel.period}`, sel,
          async (v) => (await api('PUT', `readings/${sel.reading_id}`, v)).message, editFields) : crud.need())}>Исправить</button>
        <button onClick={() => crud.remove(`readings/${sel?.reading_id}`, `Удалить начисление за ${sel?.period} (${sel?.tenant})?`)}>Удалить</button>
        <button onClick={pay}>Отметить оплату</button>
        <button onClick={() => (sel ? confirm('Отменить отметку об оплате?') && crud.run(() => api('DELETE', `readings/${sel.reading_id}/pay`), 'Оплата отменена') : crud.need())}>Отменить оплату</button>
      </div>
      <Table cols={cols} rows={rows} idKey="reading_id" selected={sel?.reading_id} onSelect={crud.setSelected} />
      <small className="muted">норматив* — счётчик есть, но истёк срок поверки. Исправить или удалить можно только последнее неоплаченное начисление абонента.</small>
      {crud.form(fields)}
    </section>
  );
}

// ======================= АБОНЕНТЫ =======================
export function Apartments({ ctx }: { ctx: Ctx }) {
  const [q, setQ] = useState('');
  const { rows, reload } = useList('apartments?' + qs({ q }), ctx);
  const buildings = useList('buildings', ctx).rows;
  const crud = useCrud(ctx, reload);
  const sel = crud.selected;
  const r = ctx.meta.refs;

  const cols: Col[] = [
    { key: 'account', title: 'Л/с' },
    { key: 'name', title: 'Квартиросъёмщик', render: (a) => `${a.last_name} ${a.first_name} ${a.patronymic ?? ''}` },
    { key: 'address', title: 'Адрес', render: (a) => `${a.address}, кв. ${a.flat}` },
    { key: 'flat_type', title: 'Вид' }, { key: 'people', title: 'Жильцов' }, { key: 'phone', title: 'Телефон' },
    { key: 'stop', title: 'Задвижка', type: 'bool' }, { key: 'number', title: 'Счётчик' },
    { key: 'verify_until', title: 'Поверка до', render: (a) => a.verify_until &&
      <span className={a.verify_until < today() ? 'error' : ''}>{fmtDate(a.verify_until)}</span> },
    { key: 'debt', title: 'Долг, руб.', type: 'money', total: true },
  ];
  const fields: Field[] = [
    { key: 'building_id', label: 'Дом', type: 'select', options: buildings.map((b) => ({ value: b.building_id, label: b.address })) },
    { key: 'flat', label: 'Номер квартиры', type: 'number' },
    { key: 'flat_type', label: 'Вид квартиры (код 1–9)', type: 'number' },
    { key: 'people', label: 'Количество проживающих', type: 'number' },
    { key: 'last_name', label: 'Фамилия', section: 'Ответственный квартиросъёмщик' },
    { key: 'first_name', label: 'Имя' }, { key: 'patronymic', label: 'Отчество' },
    { key: 'passport', label: 'Паспорт' }, { key: 'phone', label: 'Телефон' },
    { key: 'account', label: 'Номер абонентской книжки', section: 'Абонентская книжка' },
    { key: 'date_count', label: 'Дата выдачи книжки', type: 'date' },
    { key: 'stop', label: 'Задвижка на входе в квартиру', type: 'checkbox' },
    { key: 'number', label: 'Номер счётчика', section: 'Счётчик газа',
      hint: 'Пусто — счётчика нет (плата по нормативу). Новый номер — замена счётчика.' },
    { key: 'view_number', label: 'Дата поверки', type: 'date' },
    { key: 'when_made', label: 'Дата изготовления', type: 'date' },
    { key: 'made_in', label: 'Страна изготовления', list: r.countries },
    { key: 'start_result', label: 'Начальные показания, м³', type: 'number' },
  ];
  const save = (id?: number) => (v: Row) => api(id ? 'PUT' : 'POST', id ? `apartments/${id}` : 'apartments', v);

  return (
    <section>
      <div className="toolbar">
        <input placeholder="Поиск: книжка, ФИО, адрес, счётчик" value={q} onChange={(e) => setQ(e.target.value)} className="grow" />
        <button className="primary" onClick={() => crud.open('Новый абонент', { flat_type: 1, people: 1, date_count: today(), start_result: 0 }, save())}>Добавить</button>
        <button onClick={() => (sel ? crud.open(`Абонент ${sel.account}`, sel, save(sel.apartment_id)) : crud.need())}>Изменить</button>
        <button onClick={() => crud.remove(`apartments/${sel?.apartment_id}`, `Удалить абонента ${sel?.account}?`)}>Удалить</button>
      </div>
      <Table cols={cols} rows={rows} idKey="apartment_id" selected={sel?.apartment_id} onSelect={crud.setSelected}
             onOpen={(a) => crud.open(`Абонент ${a.account}`, a, save(a.apartment_id))} />
      {crud.form(fields)}
    </section>
  );
}

// ======================= ДОМА =======================
export function Buildings({ ctx }: { ctx: Ctx }) {
  const { rows, reload } = useList('buildings', ctx);
  const crud = useCrud(ctx, reload);
  const sel = crud.selected;
  const [version, setVersion] = useState(0); // чтобы перезагрузить фото после замены
  const r = ctx.meta.refs;

  const cols: Col[] = [
    { key: 'address', title: 'Адрес' }, { key: 'district', title: 'Район' }, { key: 'material', title: 'Стены' },
    { key: 'floor', title: 'Перекрытия' }, { key: 'owner', title: 'Балансодержатель' },
    { key: 'doorway', title: 'Подъездов', type: 'num' }, { key: 'flats', title: 'Квартир', type: 'num' },
    { key: 'registered', title: 'Абонентов', type: 'num', total: true },
  ];
  const fields: Field[] = [
    { key: 'address', label: 'Адрес' }, { key: 'district', label: 'Район', list: r.districts },
    { key: 'material', label: 'Тип стен', list: r.materials }, { key: 'floor', label: 'Тип перекрытий', list: r.floors },
    { key: 'owner', label: 'Балансодержатель', list: r.owners },
    { key: 'doorway', label: 'Количество подъездов', type: 'number' }, { key: 'flats', label: 'Количество квартир', type: 'number' },
  ];
  const save = (id?: number) => (v: Row) => api(id ? 'PUT' : 'POST', id ? `buildings/${id}` : 'buildings', v);
  const upload = (file?: File) => {
    if (!sel || !file) return;
    const reader = new FileReader();
    reader.onload = () => crud.run(() => api('PUT', `buildings/${sel.building_id}/picture`,
      { data: String(reader.result).split(',')[1], type: file.type }), 'Фото загружено').then(() => setVersion(version + 1));
    reader.readAsDataURL(file);
  };
  const current = rows.find((b) => b.building_id === sel?.building_id);

  return (
    <section className="split">
      <div className="grow">
        <div className="toolbar">
          <button className="primary" onClick={() => crud.open('Новый дом', { doorway: 1, flats: 1 }, save())}>Добавить</button>
          <button onClick={() => (sel ? crud.open(sel.address, sel, save(sel.building_id)) : crud.need())}>Изменить</button>
          <button onClick={() => crud.remove(`buildings/${sel?.building_id}`, `Удалить дом «${sel?.address}»?`)}>Удалить</button>
        </div>
        <Table cols={cols} rows={rows} idKey="building_id" selected={sel?.building_id} onSelect={crud.setSelected}
               onOpen={(b) => crud.open(b.address, b, save(b.building_id))} />
      </div>
      <aside className="photo">
        {current ? <>
          <h3>{current.address}</h3>
          {current.has_picture ? <img src={`/api/buildings/${current.building_id}/picture?v=${version}`} alt="Фото здания" /> : <p className="muted">Фото не загружено</p>}
          <label className="button">Загрузить фото<input type="file" accept="image/*" hidden onChange={(e) => upload(e.target.files?.[0])} /></label>
          {current.has_picture && <button onClick={() => crud.run(() => api('PUT', `buildings/${current.building_id}/picture`, {}), 'Фото удалено')}>Удалить фото</button>}
        </> : <p className="muted">Выберите дом, чтобы увидеть фото</p>}
      </aside>
      {crud.form(fields)}
    </section>
  );
}

// ======================= ОСМОТРЫ =======================
export function Inspections({ ctx }: { ctx: Ctx }) {
  const [filter, setFilter] = useState({ from: `${today().slice(0, 4)}-01-01`, to: '' });
  const { rows, reload } = useList('inspections?' + qs(filter), ctx);
  const apts = useList('apartments', ctx).rows;
  const crud = useCrud(ctx, reload);
  const sel = crud.selected;

  const cols: Col[] = [
    { key: 'prophylaxis', title: 'Дата осмотра', type: 'date' }, { key: 'quarter', title: 'Квартал' },
    { key: 'account', title: 'Л/с' }, { key: 'tenant', title: 'Абонент' },
    { key: 'address', title: 'Адрес', render: (r) => `${r.address}, кв. ${r.flat}` },
    { key: 'surname', title: 'Инспектор' }, { key: 'defect', title: 'Дефект' },
    { key: 'pay_defect', title: 'Оплачено, руб.', type: 'money', total: true }, { key: 'receipt', title: 'Квитанция' },
  ];
  const fields: Field[] = [
    { key: 'apartment_id', label: 'Абонент', type: 'select', options: apts.map((a) => ({ value: a.apartment_id, label: aptLabel(a) })) },
    { key: 'prophylaxis', label: 'Дата профилактического осмотра', type: 'date', hint: 'Осмотр проводится один раз в квартал' },
    { key: 'surname', label: 'Ответственный инспектор', list: ctx.meta.refs.inspectors },
    { key: 'defect', label: 'Обнаруженный дефект (если есть)', type: 'textarea' },
    { key: 'pay_defect', label: 'Стоимость исправления, руб.', type: 'number', hint: 'Оплачивается абонентом на месте — выписывается квитанция' },
  ];
  const save = (id?: number) => async (v: Row) => {
    const r = await api(id ? 'PUT' : 'POST', id ? `inspections/${id}` : 'inspections', v);
    return r.receipt ? `Осмотр сохранён, выписана квитанция ${r.receipt}` : 'Осмотр сохранён';
  };

  return (
    <section>
      <div className="toolbar">
        <label>С <input type="date" value={filter.from} onChange={(e) => setFilter({ ...filter, from: e.target.value })} /></label>
        <label>По <input type="date" value={filter.to} onChange={(e) => setFilter({ ...filter, to: e.target.value })} /></label>
        <button className="primary" onClick={() => crud.open('Профилактический осмотр', { prophylaxis: today(), pay_defect: 0 }, save())}>Добавить осмотр</button>
        <button onClick={() => (sel ? crud.open('Осмотр', sel, save(sel.inspection_id)) : crud.need())}>Изменить</button>
        <button onClick={() => crud.remove(`inspections/${sel?.inspection_id}`, 'Удалить запись об осмотре?')}>Удалить</button>
      </div>
      <Table cols={cols} rows={rows} idKey="inspection_id" selected={sel?.inspection_id} onSelect={crud.setSelected}
             onOpen={(r) => crud.open('Осмотр', r, save(r.inspection_id))} />
      {crud.form(fields)}
    </section>
  );
}

// ======================= ОТЧЁТЫ =======================
const TITLES: Record<string, [string, Col['type']?, boolean?]> = {
  account: ['Л/с'], tenant: ['Абонент'], phone: ['Телефон'], address: ['Адрес'], flat: ['Кв.'], months: ['Месяцев', 'num'],
  since: ['Долг с'], debt: ['Долг, руб.', 'money', true], meter: ['Счётчик'], last_period: ['Последнее начисление'],
  people: ['Жильцов', 'num'], date_view: ['Дата показаний', 'date'], result: ['Показания', 'num'],
  consumption: ['Расход, м³', 'num', true], method: ['Расчёт'], tariff: ['Тариф', 'money'], pay_month: ['Плата, руб.', 'money', true],
  paid_date: ['Оплачено', 'date'], number: ['Счётчик'], made_in: ['Страна'], when_made: ['Изготовлен', 'date'],
  view_number: ['Поверка', 'date'], verify_until: ['Поверка до', 'date'], status: ['Статус'], days_left: ['Дней осталось', 'num'],
  stop: ['Задвижка', 'bool'], last_inspection: ['Последний осмотр', 'date'], surname: ['Инспектор'],
  inspections: ['Осмотров', 'num', true], defects: ['Дефектов', 'num', true], paid_for_defects: ['Оплачено за дефекты, руб.', 'money', true],
  district: ['Район'], buildings: ['Домов', 'num', true], apartments: ['Абонентов', 'num', true],
  charged: ['Начислено, руб.', 'money', true], paid: ['Оплачено, руб.', 'money', true],
};

export function Reports({ ctx }: { ctx: Ctx }) {
  const [catalog, setCatalog] = useState<Row[]>([]);
  const [id, setId] = useState('');
  const [params, setParams] = useState<Record<string, string>>({});
  const [rows, setRows] = useState<Row[] | null>(null);
  useEffect(() => { api<Row[]>('GET', 'reports').then((c) => { setCatalog(c); choose(c[0]); }).catch((e) => ctx.notify(e.message, true)); }, []); // eslint-disable-line
  const report = catalog.find((r) => r.id === id);
  function choose(r: Row) { setId(r.id); setParams(Object.fromEntries(r.params.map((p: Row) => [p.key, p.value]))); setRows(null); }
  const build = () => api<Row[]>('GET', `reports/${id}?${qs(params)}`)
    .then((d) => { setRows(d); ctx.notify(`Строк в отчёте: ${d.length}`); }).catch((e) => ctx.notify(e.message, true));
  const cols: Col[] = rows?.[0] ? Object.keys(rows[0]).map((k) => {
    const [title, type, total] = TITLES[k] ?? [k];
    return { key: k, title, type, total };
  }) : [{ key: 'x', title: '' }];

  return (
    <section>
      <div className="toolbar">
        <select value={id} onChange={(e) => choose(catalog.find((r) => r.id === e.target.value)!)}>
          {catalog.map((r) => <option key={r.id} value={r.id}>{r.title}</option>)}
        </select>
        {report?.params.map((p: Row) => (
          <label key={p.key}>{p.label} <input type={p.type} value={params[p.key] ?? ''} onChange={(e) => setParams({ ...params, [p.key]: e.target.value })} /></label>
        ))}
        <button className="primary" onClick={build}>Сформировать</button>
        {rows && <button onClick={() => window.print()}>Печать</button>}
      </div>
      {rows && <><h2 className="print-title">{report?.title}</h2><Table cols={cols} rows={rows} /></>}
    </section>
  );
}

// ======================= ТАРИФЫ =======================
export function Settings({ ctx }: { ctx: Ctx }) {
  const [values, setValues] = useState<Record<string, string>>(
    Object.fromEntries(ctx.meta.settings.map((s) => [s.key, String(s.value)])));
  const save = () => api('PUT', 'settings', values)
    .then(() => { ctx.notify('Тарифы сохранены. Они применяются к новым начислениям, прошлые не пересчитываются'); ctx.reloadMeta(); })
    .catch((e) => ctx.notify(e.message, true));
  return (
    <section className="narrow">
      <div className="form">
        {ctx.meta.settings.map((s) => (
          <label key={s.key} className="field"><span>{s.title}</span>
            <input type="number" step="any" value={values[s.key]} onChange={(e) => setValues({ ...values, [s.key]: e.target.value })} />
          </label>
        ))}
      </div>
      <div className="actions"><button className="primary" onClick={save}>Сохранить</button></div>
      <p className="muted">Плата за месяц = расход × тариф. Расход по счётчику — разница показаний;
        без счётчика или при истёкшей поверке — проживающих × норматив.</p>
    </section>
  );
}
