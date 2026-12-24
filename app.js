// Wedding dashboard. One set of records (vendors, costs, milestones, decisions, settings)
// kept in the site's private storage behind /api; every view is derived from them.

const $ = (s, r = document) => r.querySelector(s);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const COLLS = ['vendors', 'costs', 'milestones', 'decisions'];
const TABS = ['overview', 'timeline', 'budget', 'decisions', 'vendors'];
const DEFAULTS = {
  weddingDate: '', dateConfirmed: false, reportingCurrency: 'ILS', rates: { USD: 3.333, EUR: 3.5934 }, rateNote: '',
  workstreams: ['Planning and production', 'Venues', 'Food and beverage', 'Staff', 'Photo and video', 'Hair and makeup', 'Music', 'Design and build-out', 'Staging, sound and light', 'Guests and travel'],
  events: ['Wedding', 'Shabbat dinner', 'Beach party', 'All events'],
  people: ['Steve', 'Sapir', 'Daniel', 'Alexa'],
};
const NOUN = { vendors: 'vendor', costs: 'budget line', milestones: 'timeline item', decisions: 'decision' };
const M_STATUS = [['not-started', 'Not started'], ['in-progress', 'In progress'], ['complete', 'Complete']];
const D_STATUS = [['open', 'Open'], ['approved', 'Approved'], ['declined', 'Declined'], ['resolved', 'Resolved']];
const V_STATUS = [['considering', 'Considering'], ['selected', 'Selected'], ['not-selected', 'Not selected']];
const KINDS = ['Milestone', 'Call', 'Tasting', 'Appointment', 'Meeting'];
const ATT_TYPES = ['Quote', 'Invoice', 'Contract', 'Receipt', 'Other'];

const S = {
  version: '', me: null, canWrite: true, online: false,
  data: { vendors: new Map(), costs: new Map(), milestones: new Map(), decisions: new Map() },
  settings: null, ready: {}, slow: false, error: null,
  tab: 'overview', filters: { ws: '', hideDone: false },
  sheet: null, // { coll, id, draft, error, confirmDelete }
};

/* ---------- helpers ---------- */
const settings = () => ({ ...DEFAULTS, ...(S.settings || {}) });
const list = coll => [...S.data[coll].values()];
const today = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10); };
const isDate = s => /^\d{4}-\d{2}-\d{2}$/.test(s || '');
const fmtDate = s => isDate(s) ? new Date(s + 'T12:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '';
const fmtStamp = s => { const d = new Date(s); return isNaN(d) ? '' : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }); };
const cur = c => /^[A-Z]{3}$/.test(c || '') ? c : settings().reportingCurrency;
const num = v => { if (v === '' || v == null) return null; const n = Number(String(v).replace(/[,\s]/g, '')); return Number.isFinite(n) ? n : null; };
const money = (n, c) => {
  if (n == null) return '';
  try { return new Intl.NumberFormat('en-US', { style: 'currency', currency: cur(c), maximumFractionDigits: 0 }).format(n); }
  catch { return Math.round(n).toLocaleString('en-US') + ' ' + cur(c); }
};
const label = (pairs, v) => (pairs.find(p => p[0] === v) || [, v || ''])[1];
const byDate = k => (a, b) => (a[k] || '9999').localeCompare(b[k] || '9999');
const safeUrl = u => /^https:\/\//i.test(u || '') ? u : '';
const uid = () => Math.random().toString(36).slice(2, 10);

// Convert an amount into the reporting currency. rates[c] = how many reporting-currency units one unit of c is worth (1 USD = 3.333 ILS).
function conv(n, c) {
  const st = settings(); c = cur(c);
  if (n == null) return 0;
  if (c === st.reportingCurrency) return n;
  const r = Number(st.rates?.[c]);
  return r > 0 ? n * r : null;
}
// Estimated US dollars for an amount, for the USD column. null when no rate is set.
function usd(n, c) {
  if (n == null) return null;
  const st = settings(), v = conv(n, c);
  if (v == null) return null;
  if (st.reportingCurrency === 'USD') return v;
  const r = Number(st.rates?.USD);
  return r > 0 ? v / r : null;
}
const usdText = (n, c) => { const v = usd(n, c); return v == null ? '' : money(v, 'USD'); };
const priced = c => c.estimate != null || c.expected != null || c.contracted != null;
const isPlaceholder = c => !!c.placeholder && c.expected == null && c.contracted == null;
const phIcon = `<svg class="ph-icon" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M8 1.5 14.5 8 8 14.5 1.5 8Z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-dasharray="2.2 1.8"/><circle cx="8" cy="8" r="1.6" fill="currentColor"/></svg>`;
const phMark = c => isPlaceholder(c) ? ` <span class="ph" title="Placeholder assumption: replace with a real quote">${phIcon}<span class="ph-label">Placeholder</span></span>` : '';
function costCalc(c) {
  const paid = (c.payments || []).reduce((t, p) => t + (num(p.amount) || 0), 0);
  const kind = c.contracted != null ? 'contracted' : c.expected != null ? 'expected' : 'estimate';
  const basis = c[kind] ?? 0;
  return { paid, kind, basis, balance: basis - paid };
}
function totals(costs = list('costs')) {
  const t = { original: 0, forecast: 0, contracted: 0, paid: 0, remContracted: 0, missing: new Set(), unpriced: costs.filter(c => !priced(c)).length, placeholders: costs.filter(isPlaceholder).length };
  const add = (k, n, c) => { const v = conv(n, c); if (v == null) t.missing.add(cur(c)); else t[k] += v; };
  for (const c of costs) {
    const k = costCalc(c);
    add('original', c.estimate, c.currency);
    add('forecast', k.basis, c.currency);
    add('paid', k.paid, c.currency);
    if (c.contracted != null) { add('contracted', c.contracted, c.currency); add('remContracted', c.contracted - k.paid, c.currency); }
  }
  t.variance = t.forecast - t.original;
  t.remaining = t.forecast - t.paid;
  return t;
}
const vendorName = id => S.data.vendors.get(id)?.name || '';
const who = r => r.updatedBy || (r.sample ? 'sample data' : '');
const stampText = r => !r.updatedAt ? '' : !r.updatedBy && r.sample ? 'Sample record' : `Updated ${fmtStamp(r.updatedAt)}${who(r) ? ' by ' + who(r) : ''}`;
const sampleTag = r => r.sample ? ' <span class="tag tag--sample">Sample</span>' : '';
const attCount = r => (r.attachments || []).length ? `<span class="sub">${r.attachments.length} attachment${r.attachments.length > 1 ? 's' : ''}</span>` : '';
const opts = (pairs, v) => pairs.map(p => { const [val, text] = Array.isArray(p) ? p : [p, p]; return `<option value="${esc(val)}"${val === (v ?? '') ? ' selected' : ''}>${esc(text)}</option>`; }).join('');
const wsOptions = v => { const ws = settings().workstreams; return opts([['', 'No workstream'], ...new Set([...ws, ...(v && !ws.includes(v) ? [v] : [])])].map(x => Array.isArray(x) ? x : [x, x]), v); };
const openBtn = (coll, r, text) => `<button class="linklike" type="button" data-open="${coll}:${esc(r.id)}">${esc(text || 'Untitled')}</button>`;
const addBtn = (coll, text) => S.canWrite ? `<button class="btn btn--primary" type="button" data-new="${coll}">${esc(text)}</button>` : '';
const statusSelect = (coll, r, pairs, tone) => S.canWrite
  ? `<select class="inline" data-status="${coll}:${esc(r.id)}" data-fk="${coll}:${esc(r.id)}" aria-label="Status" data-tone="${tone}">${opts(pairs, r.status)}</select>`
  : `<span class="tag${tone === 'good' ? ' tag--good' : tone === 'live' ? ' tag--live' : ''}">${esc(label(pairs, r.status))}</span>`;
function groupBy(rows, key) {
  const order = settings().workstreams, g = new Map();
  for (const r of rows) { const k = r[key] || 'No workstream'; if (!g.has(k)) g.set(k, []); g.get(k).push(r); }
  return [...g.entries()].sort((a, b) => { const i = order.indexOf(a[0]), j = order.indexOf(b[0]); return (i < 0 ? 99 : i) - (j < 0 ? 99 : j) || a[0].localeCompare(b[0]); });
}
function groupByEvent(rows) {
  const order = settings().events || [], ws = settings().workstreams, g = new Map();
  for (const r of rows) { const k = r.event || 'No event set'; if (!g.has(k)) g.set(k, []); g.get(k).push(r); }
  const rank = (list, v) => { const i = list.indexOf(v); return i < 0 ? 99 : i; };
  for (const items of g.values()) items.sort((a, b) => rank(ws, a.workstream) - rank(ws, b.workstream));
  return [...g.entries()].sort((a, b) => rank(order, a[0]) - rank(order, b[0]) || a[0].localeCompare(b[0]));
}
const usdSmall = (n, R) => R === 'USD' || !n ? '' : (v => v ? `<small>About ${esc(v)}</small>` : '')(usdText(n, R));
const unpricedNote = t => (t.placeholders ? `<small class="ph-note">${phIcon} ${t.placeholders} line${t.placeholders > 1 ? 's are' : ' is a'} placeholder${t.placeholders > 1 ? 's' : ''}</small>` : '') + (t.unpriced ? `<small>${t.unpriced} line${t.unpriced > 1 ? 's' : ''} not yet priced</small>` : '');
const loaded = () => COLLS.every(c => S.ready[c]) && S.ready.settings;
const skeleton = () => `<div class="ledger" aria-busy="true" aria-label="Loading records">${'<div class="skel"></div>'.repeat(6)}</div>`;
const empty = (text, coll, btn) => `<div class="empty"><p>${esc(text)}</p>${addBtn(coll, btn)}</div>`;

/* ---------- views ---------- */
function viewOverview() {
  const st = settings(), R = st.reportingCurrency, t = totals();
  const ms = list('milestones'), done = ms.filter(m => m.status === 'complete').length;
  const openDec = list('decisions').filter(d => d.status === 'open' || !d.status).sort(byDate('deadline'));
  const now = today();
  const upcoming = ms.filter(m => m.status !== 'complete' && m.due).sort(byDate('due')).slice(0, 6);
  const dues = list('costs').map(c => ({ c, k: costCalc(c) })).filter(x => x.c.dueDate && x.k.balance > 0).sort((a, b) => a.c.dueDate.localeCompare(b.c.dueDate)).slice(0, 5);
  const recent = COLLS.flatMap(coll => list(coll).map(r => ({ coll, r }))).filter(x => x.r.updatedAt).sort((a, b) => b.r.updatedAt.localeCompare(a.r.updatedAt)).slice(0, 6);
  let count;
  if (isDate(st.weddingDate) && st.dateConfirmed) {
    const days = Math.round((new Date(st.weddingDate) - new Date(now)) / 864e5);
    count = `<dd>${days >= 0 ? days : 0} day${days === 1 ? '' : 's'}</dd><small>until ${esc(fmtDate(st.weddingDate))}</small>`;
  } else {
    count = `<dd>September 2027</dd><small>${isDate(st.weddingDate) ? 'Pencilled for ' + esc(fmtDate(st.weddingDate)) + ', not yet confirmed' : 'Date to be confirmed. The countdown starts once it is set in Settings'}</small>`;
  }
  const miss = t.missing.size ? `<small class="over">Excludes ${esc([...t.missing].join(', '))}: no exchange rate set</small>` : '';
  return `
  <div class="view-head"><div><h1>Overview</h1><p>Wedding at the Tower of David and Zedekiah's Cave, Shabbat dinner at The Norman, then a beach party at Hilton Beach. Totals in ${esc(R)}${R !== 'USD' ? ' with US dollar estimates' : ''}.</p></div></div>
  <dl class="figures" style="--n:5">
    <div class="fig fig--lead"><dt>Wedding</dt>${count}</div>
    <div class="fig"><dt>Milestones complete</dt><dd>${done} of ${ms.length}</dd><div class="meter" role="img" aria-label="${done} of ${ms.length} complete"><i style="transform:scaleX(${ms.length ? done / ms.length : 0})"></i></div></div>
    <div class="fig"><dt>Projected total cost</dt><dd>${money(t.forecast, R)}</dd>${usdSmall(t.forecast, R)}${unpricedNote(t)}${miss}</div>
    <div class="fig"><dt>Paid to date</dt><dd>${money(t.paid, R)}</dd>${usdSmall(t.paid, R)}</div>
    <div class="fig"><dt>Remaining to pay</dt><dd>${money(t.remaining, R)}</dd>${usdSmall(t.remaining, R)}</div>
  </dl>
  <div class="cols">
    <div class="stack">
      <section class="group"><div class="group-head"><h2>Needs your decision</h2><a class="plain small" href="#decisions">All decisions</a></div>
        ${openDec.length ? `<ul class="ledger ledger--double">${openDec.map(d => `<li class="row c-brief"><div class="c-main">${openBtn('decisions', d, d.decision)}${sampleTag(d)}<span class="sub">${esc([d.workstream, (d.makers || []).join(' and ')].filter(Boolean).join(', '))}</span></div><div class="num small${d.deadline && d.deadline < now ? ' over' : ''}">${d.deadline ? (d.deadline < now ? 'Overdue, ' : 'By ') + esc(fmtDate(d.deadline)) : 'No deadline'}</div></li>`).join('')}</ul>` : `<div class="empty"><p>Nothing is waiting on Daniel or Alexa.</p></div>`}
      </section>
      <section class="group"><div class="group-head"><h2>Coming up</h2><a class="plain small" href="#timeline">Full timeline</a></div>
        ${upcoming.length ? `<ul class="ledger">${upcoming.map(m => `<li class="row c-brief"><div class="c-main">${openBtn('milestones', m, m.title)}${sampleTag(m)}<span class="sub">${esc([m.kind && m.kind !== 'Milestone' ? m.kind : '', m.workstream, m.owner].filter(Boolean).join(', '))}</span></div><div class="num small${m.due < now ? ' over' : ''}">${m.due < now ? 'Overdue, ' : ''}${esc(fmtDate(m.due))}</div></li>`).join('')}</ul>` : `<div class="empty"><p>No dated items are open.</p></div>`}
      </section>
    </div>
    <div class="stack">
      <section class="group"><div class="group-head"><h2>Cost by event</h2><a class="plain small" href="#budget">Budget</a></div>
        ${list('costs').length ? `<ul class="ledger ledger--double">${groupByEvent(list('costs')).map(([ev, items]) => { const g = totals(items); return `<li class="row c-brief"><div class="c-main"><strong>${esc(ev)}</strong><span class="sub">${items.length} line${items.length > 1 ? 's' : ''}${g.placeholders ? `, ${g.placeholders} placeholder${g.placeholders > 1 ? 's' : ''}` : ''}${g.unpriced ? `, ${g.unpriced} not yet priced` : ''}</span></div><div class="num">${money(g.forecast, R)}${R !== 'USD' && g.forecast && usdText(g.forecast, R) ? `<span class="sub">About ${esc(usdText(g.forecast, R))}</span>` : ''}</div></li>`; }).join('')}</ul>` : `<div class="empty"><p>No budget lines yet.</p></div>`}
      </section>
      <section class="group"><div class="group-head"><h2>Payments due</h2><a class="plain small" href="#budget">Budget</a></div>
        ${dues.length ? `<ul class="ledger">${dues.map(({ c, k }) => `<li class="row c-brief"><div class="c-main">${openBtn('costs', c, c.description)}${sampleTag(c)}<span class="sub">${esc(fmtDate(c.dueDate))}${c.dueDate < now ? ', overdue' : ''}</span></div><div class="num">${money(k.balance, c.currency)}</div></li>`).join('')}</ul>` : `<div class="empty"><p>No balances have a due date yet.</p></div>`}
      </section>
      <section class="group"><div class="group-head"><h2>Latest updates</h2></div>
        ${recent.length ? `<ul class="ledger">${recent.map(({ coll, r }) => `<li class="row c-brief"><div class="c-main">${openBtn(coll, r, r.title || r.description || r.decision || r.name)}<span class="sub">${esc(NOUN[coll][0].toUpperCase() + NOUN[coll].slice(1))}</span></div><div class="num small muted">${esc(fmtStamp(r.updatedAt))}${who(r) ? ', ' + esc(who(r)) : ''}</div></li>`).join('')}</ul>` : `<div class="empty"><p>Updates appear here as records change.</p></div>`}
      </section>
    </div>
  </div>`;
}

function viewTimeline() {
  const now = today(), f = S.filters;
  let rows = list('milestones');
  if (f.ws) rows = rows.filter(m => (m.workstream || '') === f.ws);
  if (f.hideDone) rows = rows.filter(m => m.status !== 'complete');
  const head = `<div class="view-head"><div><h1>Timeline</h1><p>Milestones, calls, tastings and appointments, by workstream.</p></div>
    <div class="tools"><select class="inline" data-filter="ws" data-fk="f-ws" aria-label="Workstream">${opts([['', 'All workstreams'], ...settings().workstreams.map(w => [w, w])], f.ws)}</select>
    <label class="checks small"><input type="checkbox" data-filter="hideDone" data-fk="f-done"${f.hideDone ? ' checked' : ''}> Hide complete</label>${addBtn('milestones', 'Add item')}</div></div>`;
  if (!list('milestones').length) return head + empty('No milestones or meetings yet. Add the first dated item and it will also show on the overview.', 'milestones', 'Add item');
  if (!rows.length) return head + `<div class="empty"><p>Nothing matches these filters.</p></div>`;
  return head + groupBy(rows, 'workstream').map(([ws, items]) => `
    <section class="group"><div class="group-head"><h2>${esc(ws)}</h2><span class="sum">${items.filter(i => i.status === 'complete').length} of ${items.length} complete</span></div>
    <div class="row-head c-timeline"><span>Item</span><span>Owner</span><span>Due</span><span>Status</span></div>
    <ul class="ledger ledger--double">${items.sort(byDate('due')).map(m => {
      const late = m.due && m.due < now && m.status !== 'complete';
      return `<li class="row c-timeline"><div class="c-main">${openBtn('milestones', m, m.title)}${m.kind && m.kind !== 'Milestone' ? ` <span class="tag">${esc(m.kind)}</span>` : ''}${sampleTag(m)}${m.vendorId && vendorName(m.vendorId) ? `<span class="sub">${esc(vendorName(m.vendorId))}</span>` : ''}${attCount(m)}</div>
      <div data-label="Owner" class="${m.owner ? '' : 'is-blank'}">${esc(m.owner)}</div>
      <div data-label="Due" class="${late ? 'over' : ''}${m.due ? '' : ' is-blank'}">${esc(fmtDate(m.due))}${late ? ' <span class="tag tag--late">Overdue</span>' : ''}</div>
      <div>${statusSelect('milestones', m, M_STATUS, m.status === 'complete' ? 'good' : m.status === 'in-progress' ? 'live' : '')}</div></li>`;
    }).join('')}</ul></section>`).join('');
}

function viewBudget() {
  const st = settings(), R = st.reportingCurrency, costs = list('costs'), t = totals();
  const others = [...new Set([...costs.map(c => cur(c.currency)), ...(R !== 'USD' ? ['USD'] : [])].filter(c => c !== R))];
  const rateText = others.map(c => Number(st.rates?.[c]) > 0 ? `1 ${c} = ${Number(st.rates[c])} ${R}` : `no rate set for ${c}`).join('; ');
  const head = `<div class="view-head"><div><h1>Budget</h1><p>The forecast takes the contracted amount where one exists, otherwise the latest expected cost, otherwise the estimate.</p></div><div class="tools">${addBtn('costs', 'Add budget line')}</div></div>
  <dl class="figures" style="--n:3">
    <div class="fig fig--lead"><dt>Forecast total</dt><dd>${money(t.forecast, R)}</dd>${usdSmall(t.forecast, R)}${unpricedNote(t)}</div>
    <div class="fig"><dt>Paid to date</dt><dd>${money(t.paid, R)}</dd>${usdSmall(t.paid, R)}</div>
    <div class="fig"><dt>Remaining to pay</dt><dd>${money(t.remaining, R)}</dd>${usdSmall(t.remaining, R)}</div>
  </dl>
  ${t.placeholders ? `<p class="legend">${phIcon}<span>Placeholder: an assumed amount to show the likely total. Replace it with a real quote; saving a quote clears the mark.</span></p>` : ''}<p class="assume"><span>Amounts in ${esc(R)}${R !== 'USD' ? ', with an estimated US dollar column' : ''}; ${esc(rateText)}.${st.rateNote ? ' ' + esc(st.rateNote) : ''}</span>${t.missing.size ? `<span class="over">Lines in ${esc([...t.missing].join(', '))} are left out of the totals until a rate is set.</span>` : ''}${S.canWrite ? '<button class="btn btn--quiet" type="button" data-settings>Edit assumptions</button>' : ''}</p>`;
  if (!costs.length) return head + empty('No budget lines yet. Add an allowance or a contracted cost; vendor quotes stay out of the forecast until they are linked here.', 'costs', 'Add budget line');
  const amt = (c, k, key) => c[key] == null ? '<span class="dim">–</span>' : `<span class="${k.kind === key ? 'basis' : 'dim'}">${money(c[key], c.currency)}</span>`;
  const showUsd = R !== 'USD';
  return head + groupByEvent(costs).map(([ev, items]) => {
    const g = totals(items), gu = usdText(g.forecast, R);
    return `<section class="group"><div class="group-head"><h2>${esc(ev)}</h2><span class="sum">Forecast ${money(g.forecast, R)}${showUsd && gu && g.forecast ? ` (about ${esc(gu)})` : ''}, paid ${money(g.paid, R)}${g.placeholders ? `, ${g.placeholders} placeholder${g.placeholders > 1 ? 's' : ''}` : ''}${g.unpriced ? `, ${g.unpriced} not yet priced` : ''}</span></div>
    <div class="row-head c-budget${showUsd ? ' has-usd' : ''}"><span>Item</span><span class="num">Estimate</span><span class="num">Expected</span><span class="num">Contracted</span><span class="num">Paid</span><span class="num">Balance</span>${showUsd ? '<span class="num">Forecast in USD</span>' : ''}<span>Due</span></div>
    <ul class="ledger ledger--double">${items.map(c => { const k = costCalc(c); return `<li class="row c-budget${showUsd ? ' has-usd' : ''}">
      <div class="c-main">${openBtn('costs', c, c.description)}${isPlaceholder(c) ? phMark(c) : k.kind === 'estimate' && priced(c) ? ' <span class="tag">Estimate</span>' : ''}${sampleTag(c)}<span class="sub">${esc([c.workstream, vendorName(c.vendorId) || 'no vendor yet'].filter(Boolean).join(', '))}</span>${attCount(c)}</div>
      <div class="num" data-label="Estimate">${amt(c, k, 'estimate')}</div><div class="num" data-label="Expected">${amt(c, k, 'expected')}</div><div class="num" data-label="Contracted">${amt(c, k, 'contracted')}</div>
      <div class="num" data-label="Paid">${k.paid ? money(k.paid, c.currency) : '<span class="dim">–</span>'}</div><div class="num" data-label="Balance">${priced(c) ? money(k.balance, c.currency) : '<span class="dim">Not yet priced</span>'}</div>
      ${showUsd ? `<div class="num" data-label="In USD">${priced(c) && usdText(k.basis, c.currency) ? `<span class="dim">${esc(usdText(k.basis, c.currency))}</span>` : '<span class="dim">–</span>'}</div>` : ''}
      <div data-label="Due" class="small${c.dueDate ? '' : ' is-blank'}${c.dueDate && c.dueDate < today() && k.balance > 0 ? ' over' : ''}">${esc(fmtDate(c.dueDate))}</div></li>`; }).join('')}</ul></section>`;
  }).join('');
}

function viewDecisions() {
  const all = list('decisions'), now = today();
  const head = `<div class="view-head"><div><h1>Decisions</h1><p>What needs Daniel's or Alexa's input, and what has been settled.</p></div><div class="tools">${addBtn('decisions', 'Flag a decision')}</div></div>`;
  if (!all.length) return head + empty('No decisions flagged. Flag one from here, or from any vendor or budget line.', 'decisions', 'Flag a decision');
  const open = all.filter(d => !d.status || d.status === 'open').sort(byDate('deadline'));
  const closed = all.filter(d => d.status && d.status !== 'open').sort((a, b) => (b.resultDate || '').localeCompare(a.resultDate || ''));
  const row = d => {
    const late = d.status === 'open' && d.deadline && d.deadline < now;
    const linked = [vendorName(d.vendorId), S.data.costs.get(d.costId)?.description].filter(Boolean).join(', ');
    return `<li class="row c-decisions"><div class="c-main">${openBtn('decisions', d, d.decision)}${sampleTag(d)}${d.status !== 'open' && d.result ? `<span class="sub">Outcome: ${esc(d.result)}</span>` : d.recommendation ? `<span class="sub">Steve recommends: ${esc(d.recommendation)}</span>` : ''}${linked ? `<span class="sub">Linked to ${esc(linked)}</span>` : ''}${attCount(d)}</div>
    <div data-label="Workstream" class="small${d.workstream ? '' : ' is-blank'}">${esc(d.workstream)}</div>
    <div data-label="${d.status === 'open' ? 'Deadline' : 'Decided'}" class="small${late ? ' over' : ''}">${esc(fmtDate(d.status === 'open' ? d.deadline : d.resultDate) || (d.status === 'open' ? 'No deadline' : ''))}</div>
    <div data-label="For" class="small${(d.makers || []).length ? '' : ' is-blank'}">${esc((d.makers || []).join(' and '))}</div>
    <div><span class="tag${d.status === 'approved' || d.status === 'resolved' ? ' tag--good' : d.status === 'declined' ? ' tag--late' : ' tag--live'}">${esc(label(D_STATUS, d.status || 'open'))}</span></div></li>`;
  };
  const cols = '<div class="row-head c-decisions"><span>Decision</span><span>Workstream</span><span>Date</span><span>For</span><span>Status</span></div>';
  return head + `<section class="group"><div class="group-head"><h2>Open</h2><span class="sum">${open.length}</span></div>${open.length ? cols + `<ul class="ledger ledger--double">${open.map(row).join('')}</ul>` : '<div class="empty"><p>Nothing is waiting on a decision.</p></div>'}</section>
    ${closed.length ? `<section class="group"><div class="group-head"><h2>Settled</h2><span class="sum">${closed.length}</span></div>${cols}<ul class="ledger ledger--done">${closed.map(row).join('')}</ul></section>` : ''}`;
}

function viewVendors() {
  const all = list('vendors');
  const head = `<div class="view-head"><div><h1>Vendors</h1><p>Prospective and selected vendors by category. Quotes here do not count toward the forecast until a vendor is linked to a budget line.</p></div><div class="tools">${addBtn('vendors', 'Add vendor')}</div></div>`;
  if (!all.length) return head + empty('No vendors yet. Add each option with its quote so they can be scanned side by side.', 'vendors', 'Add vendor');
  const order = { selected: 0, considering: 1, 'not-selected': 2 };
  return head + groupBy(all, 'category').map(([cat, items]) => `
    <section class="group"><div class="group-head"><h2>${esc(cat)}</h2><span class="sum">${items.length} option${items.length > 1 ? 's' : ''}</span></div>
    <div class="row-head c-vendors"><span>Vendor</span><span class="num">Quote</span><span>Notes</span><span>Budget line</span><span>Status</span></div>
    <ul class="ledger ledger--double">${items.sort((a, b) => (order[a.status] ?? 1) - (order[b.status] ?? 1) || (a.name || '').localeCompare(b.name || '')).map(v => {
      const lines = list('costs').filter(c => c.vendorId === v.id);
      const budget = lines.length ? lines.map(c => openBtn('costs', c, c.description)).join(', ')
        : v.status === 'selected' && S.canWrite ? `<button class="btn" type="button" data-new="costs" data-vendor="${esc(v.id)}">Add to budget</button>` : '<span class="dim">Not in forecast</span>';
      return `<li class="row c-vendors"><div class="c-main">${openBtn('vendors', v, v.name)}${sampleTag(v)}${safeUrl(v.url) ? `<span class="sub"><a class="plain" href="${esc(v.url)}" target="_blank" rel="noopener">Website or portfolio</a></span>` : ''}${attCount(v)}</div>
      <div class="num" data-label="Quote">${v.quote != null ? money(v.quote, v.currency) : '<span class="dim">No quote yet</span>'}</div>
      <div class="small${v.notes ? '' : ' is-blank'}" data-label="Notes">${esc(v.notes)}</div>
      <div class="small" data-label="Budget">${budget}</div>
      <div>${statusSelect('vendors', v, V_STATUS, v.status === 'selected' ? 'good' : '')}</div></li>`;
    }).join('')}</ul></section>`).join('');
}

const VIEWS = { overview: viewOverview, timeline: viewTimeline, budget: viewBudget, decisions: viewDecisions, vendors: viewVendors };

function renderNotes() {
  const n = [];
  if (S.error) n.push(`<div class="note note--error"><div class="container note-in" role="alert">${esc(S.error)}</div></div>`);
  else if (S.slow && !loaded()) n.push(`<div class="note"><div class="container note-in" role="status">Still trying to reach the shared records. What you see may be out of date.</div></div>`);
  if (!S.error && loaded() && !COLLS.some(c => list(c).some(r => r.sample)) && !S.settings) n.push(`<div class="note"><div class="container note-in"><span>The dashboard is empty. Load a set of clearly marked sample records to see how it works, or start adding your own.</span><button class="btn" type="button" data-load-samples>Load sample records</button></div></div>`);
  const samples = COLLS.reduce((t, c) => t + list(c).filter(r => r.sample).length, 0);
  if (samples) n.push(`<div class="note"><div class="container note-in"><span><strong>Sample data.</strong> ${samples} record${samples > 1 ? 's are' : ' is'} illustrative only, marked Sample. No real vendor, price or payment has been entered for them.</span>${S.canWrite ? '<button class="btn" type="button" data-clear-samples>Remove sample records</button>' : ''}</div></div>`);
  $('#notes').innerHTML = n.join('');
}

let queued = false;
function render() {
  if (queued) return; queued = true;
  requestAnimationFrame(() => {
    queued = false;
    const view = $('#view'), fk = document.activeElement?.closest?.('#view') ? document.activeElement.dataset.fk : null;
    for (const a of document.querySelectorAll('.tabs a')) a.toggleAttribute('aria-current', a.hash === '#' + S.tab), a.hash === '#' + S.tab && a.setAttribute('aria-current', 'page');
    renderNotes();
    $('#open-settings').hidden = !S.canWrite;
    view.innerHTML = S.error && !loaded() ? `<div class="empty"><p>The dashboard could not load its records.</p></div>` : loaded() ? VIEWS[S.tab]() : `<div class="view-head"><h1>${esc(S.tab[0].toUpperCase() + S.tab.slice(1))}</h1></div>` + skeleton();
    if (fk) view.querySelector(`[data-fk="${CSS.escape(fk)}"]`)?.focus();
  });
}

/* ---------- loading and saving ---------- */
async function api(url, opt = {}) {
  const r = await fetch(url, { ...opt, headers: { 'content-type': 'application/json' }, credentials: 'same-origin' });
  if (!r.ok) throw Object.assign(new Error('http ' + r.status), { status: r.status });
  return r.json();
}
function apply(r) {
  if (r.unchanged) return;
  S.version = r.version || '';
  for (const c of COLLS) S.data[c] = new Map(Object.entries(r.data?.[c] || {}).map(([id, rec]) => [id, { ...rec, id }]));
  S.settings = r.data?.settings?.main || null;
  S.applied = r.data?.settings?.applied?.ids || [];
  for (const c of [...COLLS, 'settings']) S.ready[c] = true;
  S.error = null; S.slow = false; S.online = true;
  render();
}
let lastLoad = 0;
async function load(force) {
  if (!force && Date.now() - lastLoad < 15000) return;
  lastLoad = Date.now();
  try { apply(await api('/api/data?v=' + encodeURIComponent(S.version))); }
  catch (e) { if (!loaded()) { S.error = e.status === 503 ? 'Storage is not connected yet. In Vercel, add a private Blob store to this project, then redeploy.' : e.status === 500 ? 'The storage is connected but could not be read. Check the function logs in Vercel.' : 'The records could not be loaded. Check your connection and reload the page.'; render(); } }
}
async function send(ops) { apply(await api('/api/data', { method: 'POST', body: JSON.stringify({ ops }) })); }
function stampRec(rec) { rec.updatedAt = new Date().toISOString(); rec.updatedBy = S.me || null; return rec; }
async function save(coll, id, rec) {
  id = id || uid() + uid();
  const body = { ...rec }; delete body.id;
  await send([{ op: 'set', coll, id, rec: stampRec(body) }]);
  return id;
}
function refused(e) {
  if (e?.status === 413) return 'That change is too large to save.';
  return 'That did not save. Check your connection and try again.';
}

/* ---------- the record sheet ---------- */
const F = {
  text: (k, l, v, x = '') => `<label class="field"><span>${l}</span><input type="text" name="${k}" id="f-${k}" value="${esc(v)}" ${x}></label>`,
  area: (k, l, v) => `<label class="field"><span>${l}</span><textarea name="${k}" id="f-${k}">${esc(v)}</textarea></label>`,
  date: (k, l, v) => `<label class="field"><span>${l}</span><input type="date" name="${k}" id="f-${k}" value="${esc(isDate(v) ? v : '')}"></label>`,
  money: (k, l, v) => `<label class="field"><span>${l}</span><input type="text" inputmode="decimal" name="${k}" id="f-${k}" value="${v ?? ''}" placeholder="Leave blank if unknown"></label>`,
  select: (k, l, html) => `<label class="field"><span>${l}</span><select name="${k}" id="f-${k}">${html}</select></label>`,
  cur: v => { const st = settings(); const cs = [...new Set([st.reportingCurrency, 'ILS', 'USD', 'EUR', 'GBP', ...Object.keys(st.rates || {}), cur(v)])]; return F.select('currency', 'Currency', opts(cs, cur(v))); },
  vendor: (v, l = 'Linked vendor') => F.select('vendorId', l, opts([['', 'None'], ...list('vendors').sort((a, b) => (a.name || '').localeCompare(b.name || '')).map(x => [x.id, `${x.name || 'Untitled'} (${label(V_STATUS, x.status).toLowerCase()})`])], v || '')),
};
const people = () => `<datalist id="people">${settings().people.map(p => `<option value="${esc(p)}">`).join('')}</datalist>`;

function formFields(coll, r) {
  if (coll === 'vendors') return `
    ${F.text('name', 'Vendor name', r.name, 'required')}
    <div class="pair">${F.select('category', 'Category', wsOptions(r.category))}${F.select('status', 'Selection status', opts(V_STATUS, r.status || 'considering'))}</div>
    <div class="pair">${F.money('quote', 'Quoted price', r.quote)}${F.cur(r.currency)}</div>
    ${F.text('url', 'Website or portfolio link', r.url, 'placeholder="https://"')}
    ${F.area('notes', 'Notes', r.notes)}`;
  if (coll === 'costs') return `
    ${F.text('description', 'Description', r.description, 'required')}
    <div class="pair">${F.select('event', 'Event', opts([['', 'Choose an event'], ...new Set([...(settings().events || []), ...(r.event && !(settings().events || []).includes(r.event) ? [r.event] : [])])].map(x => Array.isArray(x) ? x : [x, x]), r.event || ''))}${F.select('workstream', 'Line item type', wsOptions(r.workstream))}</div>
    ${F.vendor(r.vendorId, 'Vendor')}
    ${r.placeholder ? `<label class="checks small"><input type="checkbox" name="placeholder" id="f-placeholder" checked> The estimate is a placeholder assumption, not a real quote</label>` : ''}
    <div class="trio">${F.money('estimate', 'Original estimate', r.estimate)}${F.money('expected', 'Latest expected cost', r.expected)}${F.money('contracted', 'Contracted amount', r.contracted)}</div>
    <div class="pair">${F.cur(r.currency)}${F.date('dueDate', 'Payment due', r.dueDate)}</div>
    <div class="sub-block"><h3>Deposits and payments</h3><div id="pay-list"></div><div><button class="btn" type="button" data-add-pay>Add a payment</button></div></div>
    ${F.area('notes', 'Notes', r.notes)}`;
  if (coll === 'milestones') return `
    ${F.text('title', 'Title', r.title, 'required')}
    <div class="pair">${F.select('kind', 'Type', opts(KINDS, r.kind || 'Milestone'))}${F.select('workstream', 'Workstream', wsOptions(r.workstream))}</div>
    <div class="trio">${F.text('owner', 'Owner', r.owner, 'list="people"')}${F.date('due', 'Date', r.due)}${F.select('status', 'Status', opts(M_STATUS, r.status || 'not-started'))}</div>${people()}
    ${F.vendor(r.vendorId)}
    ${F.area('notes', 'Notes', r.notes)}`;
  const mk = r.makers || ['Daniel', 'Alexa'];
  return `
    ${F.text('decision', 'Decision needed', r.decision, 'required')}
    <div class="pair">${F.select('workstream', 'Workstream', wsOptions(r.workstream))}${F.date('deadline', 'Deadline', r.deadline)}</div>
    ${F.area('options', 'Options', r.options)}
    ${F.text('recommendation', "Planner's recommendation", r.recommendation)}
    <fieldset class="field"><legend>Decision maker</legend><div class="checks">${['Daniel', 'Alexa'].map(p => `<label><input type="checkbox" name="makers" id="f-mk-${p}" value="${p}"${mk.includes(p) ? ' checked' : ''}> ${p}</label>`).join('')}</div></fieldset>
    <div class="pair">${F.vendor(r.vendorId)}${F.select('costId', 'Linked budget line', opts([['', 'None'], ...list('costs').map(c => [c.id, c.description || 'Untitled'])], r.costId || ''))}</div>
    <div class="sub-block"><h3>Outcome</h3>
    <div class="pair">${F.select('status', 'Status', opts(D_STATUS, r.status || 'open'))}${F.date('resultDate', 'Date decided', r.resultDate)}</div>
    ${F.text('result', 'Result', r.result, 'placeholder="What was decided"')}</div>`;
}

function renderPayments() {
  const el = $('#pay-list'); if (!el) return;
  const d = S.sheet.draft;
  el.innerHTML = d.payments.length ? d.payments.map((p, i) => `<div class="line line--pay">
    <input type="date" aria-label="Payment date" data-pay="${i}:date" id="f-pay-${esc(p.id)}-d" value="${esc(isDate(p.date) ? p.date : '')}">
    <input type="text" inputmode="decimal" aria-label="Amount" placeholder="Amount" data-pay="${i}:amount" id="f-pay-${esc(p.id)}-a" value="${p.amount ?? ''}">
    <input type="text" aria-label="Note" placeholder="Deposit, instalment, balance" data-pay="${i}:note" id="f-pay-${esc(p.id)}-n" value="${esc(p.note)}">
    <button class="btn btn--quiet" type="button" data-del-pay="${i}">Remove</button></div>`).join('') : '<p class="small muted">No payments recorded.</p>';
}
function renderAttachments() {
  const el = $('#att-list'); if (!el) return;
  const d = S.sheet.draft;
  el.innerHTML = d.attachments.length ? d.attachments.map((a, i) => {
    const href = a.path ? '/api/file?p=' + encodeURIComponent(a.path) : safeUrl(a.url);
    return `<div class="line line--att"><span>${href ? `<a class="plain" href="${esc(href)}" target="_blank" rel="noopener">${esc(a.label || 'Attachment')}</a>` : esc(a.label || 'Attachment')}</span><span class="tag">${esc(a.type || 'Other')}</span>${S.canWrite ? `<button class="btn btn--quiet" type="button" data-del-att="${i}">Remove</button>` : '<span></span>'}</div>`;
  }).join('') : '<p class="small muted">No quotes, invoices, contracts or receipts attached.</p>';
}

function openSheet(coll, id, prefill = {}) {
  const rec = id ? S.data[coll].get(id) : null;
  if (id && !rec) return;
  const r = { ...(rec || prefill) };
  S.sheet = { coll, id: id || null, draft: { payments: (r.payments || []).map(p => ({ ...p })), attachments: (r.attachments || []).map(a => ({ ...a })) }, base: r };
  const dlg = $('#sheet'), ro = !S.canWrite;
  const extra = ro ? '' : coll === 'vendors' ? `<button class="btn" type="submit" name="then" value="costs">Save and add to budget</button><button class="btn" type="submit" name="then" value="decisions">Save and flag a decision</button>`
    : coll === 'costs' ? `<button class="btn" type="submit" name="then" value="decisions">Save and flag a decision</button>` : '';
  dlg.innerHTML = `<form method="dialog" novalidate>
    <div class="sheet-head"><h2 id="sheet-title">${id ? (ro ? 'View ' : 'Edit ') : 'New '}${NOUN[coll]}</h2><button class="btn btn--quiet" type="button" data-close>Close</button></div>
    <div class="sheet-body"><fieldset ${ro ? 'disabled' : ''} style="display:grid;gap:var(--space-md)">${formFields(coll, r)}
      ${r.sample ? `<label class="checks small"><input type="checkbox" name="sample" id="f-sample" checked> This is sample data. Untick once it reflects a real record</label>` : ''}</fieldset>
      <div class="sub-block"><h3>Attachments and links</h3><div id="att-list"></div>
      ${ro ? '' : `<div class="line line--add"><select id="att-type" aria-label="Attachment type">${opts(ATT_TYPES, 'Quote')}</select><input type="text" id="att-label" placeholder="Label" aria-label="Label"><input type="url" id="att-url" placeholder="https:// link to the file" aria-label="Link"><button class="btn" type="button" data-add-link>Add link</button></div>
      <div><label class="btn" for="att-file">Upload a file</label><input class="visually-hidden" type="file" id="att-file"> <span class="small muted" id="att-status"></span></div>`}</div>
      <p class="form-error" id="form-error" role="alert" hidden></p>
    </div>
    <div class="sheet-foot">${ro ? '' : `<button class="btn btn--primary" type="submit" name="then" value="">Save</button>${extra}`}<span class="spacer"></span>
      ${id && !ro ? '<span id="del-zone"><button class="btn btn--danger" type="button" data-delete>Delete</button></span>' : ''}
      ${rec ? `<span class="stamp">${esc(stampText(rec))}</span>` : ''}</div></form>`;
  renderPayments(); renderAttachments();
  if (!dlg.open) dlg.showModal();
}
function closeSheet() { S.sheet = null; const d = $('#sheet'); if (d.open) d.close(); }
function formError(msg) { const e = $('#form-error'); if (e) { e.textContent = msg; e.hidden = !msg; } }

function gather(form) {
  const { coll, draft, base } = S.sheet, fd = new FormData(form), g = k => String(fd.get(k) ?? '').trim();
  const rec = { ...base };
  delete rec.id;
  if (coll === 'vendors') Object.assign(rec, { name: g('name'), category: g('category'), status: g('status'), quote: num(g('quote')), currency: g('currency'), url: g('url'), notes: g('notes') });
  if (coll === 'costs') Object.assign(rec, { description: g('description'), event: g('event'), workstream: g('workstream'), vendorId: g('vendorId'), estimate: num(g('estimate')), expected: num(g('expected')), contracted: num(g('contracted')), currency: g('currency'), dueDate: g('dueDate'), notes: g('notes'), placeholder: fd.get('placeholder') === 'on' && num(g('expected')) == null && num(g('contracted')) == null,
    payments: draft.payments.filter(p => num(p.amount) != null).map(p => ({ id: p.id, date: p.date || '', amount: num(p.amount), note: p.note || '' })) });
  if (coll === 'milestones') Object.assign(rec, { title: g('title'), kind: g('kind'), workstream: g('workstream'), owner: g('owner'), due: g('due'), status: g('status'), vendorId: g('vendorId'), notes: g('notes') });
  if (coll === 'decisions') {
    Object.assign(rec, { decision: g('decision'), workstream: g('workstream'), deadline: g('deadline'), options: g('options'), recommendation: g('recommendation'), makers: fd.getAll('makers').map(String), vendorId: g('vendorId'), costId: g('costId'), status: g('status'), result: g('result'), resultDate: g('resultDate') });
    if (rec.status !== 'open' && !rec.resultDate) rec.resultDate = today();
    if (rec.status === 'open') { rec.result = ''; rec.resultDate = ''; }
  }
  rec.attachments = draft.attachments;
  if (base.sample) rec.sample = fd.get('sample') === 'on';
  return rec;
}
const TITLE = { vendors: 'name', costs: 'description', milestones: 'title', decisions: 'decision' };

async function submitSheet(form, then) {
  const { coll, id } = S.sheet, rec = gather(form);
  if (!rec[TITLE[coll]]) { formError('Add a ' + (coll === 'vendors' ? 'name' : coll === 'costs' ? 'description' : coll === 'milestones' ? 'title' : 'decision') + ' before saving.'); $('#f-' + TITLE[coll])?.focus(); return; }
  if (rec.url && !safeUrl(rec.url)) { formError('The link needs to start with https://'); return; }
  for (const b of form.querySelectorAll('button')) b.disabled = true;
  try {
    const newId = await save(coll, id, rec);
    const v = coll === 'vendors' ? { ...rec, id: newId } : null;
    closeSheet();
    if (then === 'costs' && v) openSheet('costs', null, { vendorId: newId, workstream: v.category, description: v.name, expected: v.quote, estimate: v.quote, currency: v.currency });
    if (then === 'decisions') openSheet('decisions', null, coll === 'vendors' ? { vendorId: newId, workstream: rec.category } : { costId: newId, vendorId: rec.vendorId, workstream: rec.workstream });
  } catch (e) {
    for (const b of form.querySelectorAll('button')) b.disabled = false;
    formError(refused(e)); render();
  }
}

/* ---------- settings sheet ---------- */
function openSettings() {
  const st = settings(), used = [...new Set([...list('costs'), ...list('vendors')].map(r => cur(r.currency)).concat(Object.keys(st.rates || {})))].filter(c => c !== st.reportingCurrency);
  S.sheet = { coll: 'settings', id: 'main', draft: { payments: [], attachments: [] }, base: st };
  const dlg = $('#sheet');
  dlg.innerHTML = `<form method="dialog" novalidate>
    <div class="sheet-head"><h2 id="sheet-title">Settings</h2><button class="btn btn--quiet" type="button" data-close>Close</button></div>
    <div class="sheet-body">
      ${F.select('iam', 'You are (on this device)', opts(st.people, S.me || ''))}
      <div class="pair">${F.date('weddingDate', 'Wedding date', st.weddingDate)}<fieldset class="field"><legend>Status</legend><div class="checks"><label><input type="checkbox" name="dateConfirmed" id="f-dateConfirmed"${st.dateConfirmed ? ' checked' : ''}> Date is confirmed</label></div></fieldset></div>
      <div class="sub-block"><h3>Currency assumptions</h3>
      ${F.select('reportingCurrency', 'Reporting currency', opts([...new Set([st.reportingCurrency, 'USD', 'ILS', 'EUR', 'GBP'])], st.reportingCurrency))}
      ${used.map(c => `<label class="field"><span>1 ${esc(c)} equals how many ${esc(st.reportingCurrency)}</span><input type="text" inputmode="decimal" name="rate-${esc(c)}" id="f-rate-${esc(c)}" value="${st.rates?.[c] ?? ''}"></label>`).join('')}
      ${F.text('newCur', 'Add a currency (three-letter code)', '', 'maxlength="3" placeholder="EUR"')}
      ${F.text('rateNote', 'Note on the rate used', st.rateNote, 'placeholder="Source and date of the rate"')}
      <p class="small muted">Changing the reporting currency re-bases the rates. Lines in a currency with no rate are left out of totals and flagged.</p></div>
      <div class="sub-block"><h3>Events</h3>${F.area('events', 'One per line. The budget is grouped by these', (st.events || []).join('\n'))}</div>
      <div class="sub-block"><h3>Workstreams</h3>${F.area('workstreams', 'One per line. Used as timeline and budget groups and vendor categories', st.workstreams.join('\n'))}</div>
      <p class="form-error" id="form-error" role="alert" hidden></p>
    </div>
    <div class="sheet-foot"><button class="btn btn--primary" type="submit" name="then" value="">Save</button><span class="spacer"></span>${S.settings?.updatedAt ? `<span class="stamp">${esc(stampText(S.settings))}</span>` : ''}</div></form>`;
  if (!dlg.open) dlg.showModal();
}
async function submitSettings(form) {
  const st = settings(), fd = new FormData(form), g = k => String(fd.get(k) ?? '').trim();
  const R = g('reportingCurrency') || st.reportingCurrency;
  let rates = {};
  for (const [k, v] of fd.entries()) if (k.startsWith('rate-') && num(v) > 0) rates[k.slice(5)] = num(v);
  const nc = g('newCur').toUpperCase();
  if (nc && !/^[A-Z]{3}$/.test(nc)) { formError('Currency codes are three letters, such as EUR.'); return; }
  if (nc && nc !== R && !(nc in rates)) rates[nc] = st.rates?.[nc] ?? 0;
  if (R !== st.reportingCurrency) { // re-base: rates were old-reporting-currency units per one unit of each currency
    const k = rates[R]; const re = {};
    if (k > 0) { for (const [c, v] of Object.entries(rates)) if (c !== R && v > 0) re[c] = +(v / k).toFixed(6); re[st.reportingCurrency] = +(1 / k).toFixed(6); }
    rates = re;
  }
  const evs = g('events').split('\n').map(s => s.trim()).filter(Boolean);
  const ws = g('workstreams').split('\n').map(s => s.trim()).filter(Boolean);
  const body = ({ weddingDate: g('weddingDate'), dateConfirmed: fd.get('dateConfirmed') === 'on', reportingCurrency: R, rates, rateNote: g('rateNote'), workstreams: ws.length ? [...new Set(ws)] : st.workstreams, events: evs.length ? [...new Set(evs)] : st.events, people: st.people });
  const iam = g('iam'); if (iam) { S.me = iam; try { localStorage.setItem('wd-name', iam); } catch {} }
  try { await send([{ op: 'set', coll: 'settings', id: 'main', rec: stampRec(body) }]); closeSheet(); } catch (e) { formError(refused(e)); }
}

/* ---------- events ---------- */
document.addEventListener('click', async e => {
  const t = e.target.closest('button, a, label'); if (!t) return;
  const d = t.dataset;
  if (d.open) { const [c, id] = d.open.split(':'); openSheet(c, id); }
  else if (d.new) openSheet(d.new, null, d.vendor ? (v => ({ vendorId: v.id, workstream: v.category, description: v.name, expected: v.quote, estimate: v.quote, currency: v.currency, event: 'Wedding' }))(S.data.vendors.get(d.vendor) || {}) : { workstream: S.tab === 'timeline' ? S.filters.ws : '' });
  else if ('settings' in d || t.id === 'open-settings') openSettings();
  else if ('close' in d) closeSheet();
  else if (d.iam) { S.me = d.iam; try { localStorage.setItem('wd-name', d.iam); } catch {} closeSheet(); }
  else if ('loadSamples' in d) { t.disabled = true; try { const seed = await (await fetch('./seed.json')).json(); await send(seed.ops); } catch (err) { S.error = refused(err); render(); } }
  else if ('addPay' in d) { S.sheet.draft.payments.push({ id: uid(), date: today(), amount: '', note: '' }); renderPayments(); $('#pay-list .line:last-child input[data-pay$="amount"]')?.focus(); }
  else if (d.delPay) { S.sheet.draft.payments.splice(+d.delPay, 1); renderPayments(); }
  else if (d.delAtt) { S.sheet.draft.attachments.splice(+d.delAtt, 1); renderAttachments(); }
  else if ('addLink' in d) {
    const url = $('#att-url').value.trim(), lab = $('#att-label').value.trim();
    if (!safeUrl(url)) { formError('Attachment links need to start with https://'); $('#att-url').focus(); return; }
    formError(''); S.sheet.draft.attachments.push({ id: uid(), type: $('#att-type').value, label: lab || url.replace(/^https:\/\//, '').slice(0, 40), url });
    $('#att-url').value = ''; $('#att-label').value = ''; renderAttachments();
  }
  else if ('delete' in d) $('#del-zone').innerHTML = '<span class="small">Delete this record? </span><button class="btn btn--danger" type="button" data-delete-yes>Yes, delete</button> <button class="btn" type="button" data-delete-no>Keep</button>';
  else if ('deleteNo' in d) $('#del-zone').innerHTML = '<button class="btn btn--danger" type="button" data-delete>Delete</button>';
  else if ('deleteYes' in d) { const { coll, id } = S.sheet; try { await send([{ op: 'delete', coll, id }]); closeSheet(); } catch (err) { formError(refused(err)); } }
  else if ('clearSamples' in d) {
    if (d.armed !== '1') { t.dataset.armed = '1'; t.textContent = 'Confirm: remove all sample records'; t.classList.add('btn--danger'); return; }
    t.disabled = true;
    try { await send(COLLS.flatMap(c => list(c).filter(r => r.sample).map(r => ({ op: 'delete', coll: c, id: r.id })))); } catch (err) { S.error = refused(err); render(); }
  }
});
document.addEventListener('change', async e => {
  const t = e.target, d = t.dataset;
  if (d.status) {
    const [coll, id] = d.status.split(':'), rec = S.data[coll].get(id); if (!rec) return;
    try { await save(coll, id, { ...rec, status: t.value }); } catch (err) { S.error = refused(err); render(); }
  } else if (d.filter) { S.filters[d.filter] = t.type === 'checkbox' ? t.checked : t.value; render(); }
  else if (t.id === 'att-file' && t.files[0]) {
    const file = t.files[0], status = $('#att-status'); status.textContent = 'Uploading ' + file.name;
    try {
      const { upload } = await import('./vendor/blob-client.js');
      const safe = file.name.replace(/[^\w.\- ]/g, '_').slice(-120) || 'file';
      const a = await upload('files/' + safe, file, { access: 'private', handleUploadUrl: '/api/upload', multipart: file.size > 8e6, onUploadProgress: p => { status.textContent = `Uploading ${file.name}, ${Math.round(p.percentage)}%`; } });
      S.sheet?.draft.attachments.push({ id: uid(), type: $('#att-type').value, label: $('#att-label').value.trim() || file.name, path: a.pathname });
      status.textContent = ''; renderAttachments();
    } catch (err) { status.textContent = 'That file could not be uploaded. Try again, or add a link to it instead.'; }
    t.value = '';
  }
});
document.addEventListener('input', e => {
  const p = e.target.dataset?.pay;
  if (p && S.sheet) { const [i, k] = p.split(':'); S.sheet.draft.payments[+i][k] = e.target.value; }
});
document.addEventListener('submit', e => {
  e.preventDefault(); if (!S.sheet || S.sheet.coll === 'iam') return;
  const then = e.submitter?.value || '';
  S.sheet.coll === 'settings' ? submitSettings(e.target) : submitSheet(e.target, then);
});
$('#sheet').addEventListener('cancel', e => { if (S.sheet?.coll === 'iam') e.preventDefault(); else S.sheet = null; });
function route() { const h = location.hash.slice(1); S.tab = TABS.includes(h) ? h : 'overview'; render(); window.scrollTo(0, 0); }
addEventListener('hashchange', route);

/* ---------- who is using this device ---------- */
function askName() {
  S.sheet = { coll: 'iam', draft: { payments: [], attachments: [] } };
  const dlg = $('#sheet');
  dlg.innerHTML = `<form method="dialog" novalidate><div class="sheet-head"><h2 id="sheet-title">Who is using this device?</h2></div>
    <div class="sheet-body"><p>Your name is recorded next to the changes you make. You can change it later in Settings.</p>
    <div class="tools">${settings().people.map(p => `<button class="btn" type="button" data-iam="${esc(p)}">${esc(p)}</button>`).join('')}</div></div></form>`;
  if (!dlg.open) dlg.showModal();
}

/* ---------- one-time starter records ---------- */
// starter.json holds real records entered on the couple's behalf. Each batch is applied once,
// then remembered, so later edits or deletions on the site are never overwritten.
async function applyStarter() {
  try {
    const r = await fetch('./starter.json', { cache: 'no-store' }); if (!r.ok) return;
    const file = await r.json();
    const todo = (file.batches || [file]).filter(b => b?.id && !S.applied.includes(b.id));
    if (!todo.length) return;
    await send([...todo.flatMap(b => b.ops), { op: 'set', coll: 'settings', id: 'applied', rec: { ids: [...S.applied, ...todo.map(b => b.id)] } }]);
  } catch {}
}

/* ---------- start ---------- */
async function start() {
  try { S.me = localStorage.getItem('wd-name'); } catch {}
  route();
  const slowTimer = setTimeout(() => { if (!loaded()) { S.slow = true; render(); } }, 10000);
  await load(true); clearTimeout(slowTimer);
  if (loaded()) await applyStarter();
  if (loaded() && !S.me) askName();
  document.addEventListener('visibilitychange', () => { if (!document.hidden) load(); });
  addEventListener('focus', () => load());
}
start();
