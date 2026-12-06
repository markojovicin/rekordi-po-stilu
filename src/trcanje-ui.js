// LAPFORM · Trčanje: prikaz rekorda (kartice, matrica po godinama, istorija, detalji, isključivanje aktivnosti).
import { DISTANCE_TR, NAZIV_DIST, PROCENA, ALG_TR, rekordiTrcanja, formatTr, tempoKm } from './trcanje.js';

const $ = s => document.querySelector(s);
const sr = () => document.documentElement.dataset.jezik === 'sr';
const L = (a, b) => (sr() ? a : b);
const lokal = () => (sr() ? 'sr-Latn-RS' : 'en-GB');
const datum = t => new Date(t).toLocaleDateString(lokal(), { day: 'numeric', month: sr() ? 'numeric' : 'short', year: 'numeric' });
const km = m => (m / 1000).toFixed(m >= 100000 ? 0 : 2).replace('.', sr() ? ',' : '.');
function el(tag, attrs = {}, ...deca) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') e.className = v; else if (k === 'style') e.style.cssText = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else if (v !== false && v != null) e.setAttribute(k, v);
  }
  for (const d of deca.flat()) if (d != null) e.append(d.nodeType ? d : document.createTextNode(d));
  return e;
}
const KARTICE = [1000, 5000, 10000, 21097.5, 42195];
const BOJE = { 100: '#FDA4AF', 200: '#F9A8D4', 800: '#E879F9', 1500: '#67E8F9', 16093.44: '#FDBA74', 20000: '#D8B4FE', 25000: '#E9D5FF', 400: '#F472B6', 1000: '#00E5FF', 1609.344: '#22D3EE', 3000: '#38BDF8', 5000: '#10B981', 10000: '#F59E0B', 15000: '#FB923C', 21097.5: '#A855F7', 30000: '#C084FC', 42195: '#F43F5E' };
const K_ISKLJ = 'lapform:trcanje-iskljucene', K_TRAKA = 'lapform:trcanje-traka';

let aktivnosti = [];   // sažeci trčanja (citajTrcanje + id, naziv)
let iskljucene = new Set();
let traka = false;
let rez = null;
try { iskljucene = new Set(JSON.parse(localStorage.getItem(K_ISKLJ) || '[]')); traka = localStorage.getItem(K_TRAKA) === '1'; } catch { /* */ }
const sacuvajIskljucene = () => localStorage.setItem(K_ISKLJ, JSON.stringify([...iskljucene]));

/** Dodaj trčanja (iz workera ili ekstenzije). connect: [{id,start,naziv}] iz Garmin izvoza. */
export function primiTrcanja(nova, connect = []) {
  const poId = new Map(connect.map(c => [String(c.id), c]));
  const vidjeno = new Set(aktivnosti.map(a => a.kljuc));
  for (const a of nova) {
    if (vidjeno.has(a.kljuc)) continue;
    // isto trčanje kao FIT i kao TCX/GPX: isti početak (±2 min)
    if (aktivnosti.some(b => Math.abs(b.start - a.start) < 120000)) continue;
    vidjeno.add(a.kljuc);
    const idIzImena = a.id || ((a.ime || '').match(/(\d{8,})/) || [])[1];
    let c = idIzImena && poId.get(String(idIzImena));
    if (!c) c = connect.reduce((best, x) => { const d = Math.abs(x.start - a.start); return d < 120000 && (!best || d < Math.abs(best.start - a.start)) ? x : best; }, null);
    aktivnosti.push({ ...a, id: c?.id || idIzImena || null, naziv: a.naziv || c?.naziv || '' });
  }
  aktivnosti.sort((x, y) => y.start - x.start);
  preracunajTrcanje();
  return aktivnosti.length;
}
export const brojTrcanja = () => aktivnosti.length;
export function ocistiTrcanja() { aktivnosti = []; }

function preracunajTrcanje() {
  rez = aktivnosti.length ? rekordiTrcanja(aktivnosti, { traka, iskljucene }) : null;
  crtaj();
}

function crtaj() {
  const box = $('#tr-rezultati'); if (!box) return;
  box.hidden = !rez;
  $('#tr-prazno').hidden = !!rez;
  if (!rez) return;
  const godine = Object.keys(rez.godine).map(Number).sort((a, b) => b - a);
  const sumnjive = aktivnosti.filter(a => a.sumnjivih).length;
  const brTraka = aktivnosti.filter(a => a.traka).length;
  $('#tr-info').replaceChildren(...el('span', {}, L('ANALIZIRANO: ', 'ANALYSED: '), el('b', {}, L(`${rez.broj} trčanja`, `${rez.broj} runs`)),
    sumnjive ? [' · ', el('span', { class: 'z' }, L(`GPS skokovi pronađeni u ${sumnjive} trčanja`, `GPS glitches found in ${sumnjive} runs`))] : null,
    iskljucene.size ? ` · ${L('isključeno', 'excluded')}: ${iskljucene.size}` : null).childNodes);
  const staro = aktivnosti.filter(a => a.alg !== ALG_TR).length;
  const ob = $('#tr-staro'); ob.hidden = !staro;
  ob.textContent = staro ? L(`${staro} trčanja je izračunato starijom verzijom (bez novih distanci). Klikni „↻ Osveži iz Garmin-a” da se ponovo preuzmu i izračunaju (prvi put traje par minuta).`,
    `${staro} runs were calculated by an older version (without the new distances). Click “↻ Sync Garmin” to download and recalculate them (takes a few minutes once).`) : '';
  const cb = $('#tr-traka'); cb.checked = traka; $('#tr-traka-l').hidden = !brTraka;
  // kartice
  $('#tr-kartice').replaceChildren(...KARTICE.map(D => {
    const r = rez.ukupno[D]?.cisto;
    return el('button', { class: 'stil-k' + (r ? '' : ' prazna'), type: 'button', style: `--c:${BOJE[D]}`, disabled: r ? null : '', onclick: r ? () => detalji(D, r, rez.ukupno[D]) : null },
      el('span', { class: 'naz' }, naziv(D)), el('span', { class: 'en' }, ' '),
      el('span', { class: 'vreme' }, r ? formatTr(r.vreme) : '—'),
      r ? el('span', { class: 'tempo' }, tempoKm(r.vreme, D)) : null,
      el('span', { class: 'meta' }, r ? datum(r.a.start) : L('još nema', 'none yet')));
  }));
  // najduže
  const n = rez.najduze;
  $('#tr-najduze').replaceChildren(n ? el('div', { class: 'najduze-k', style: '--c:#00E5FF' },
    el('span', { class: 'naz' }, L('Najduže trčanje', 'Longest run')), el('span', { class: 'vel' }, `${km(n.distanca)} km`),
    el('span', { class: 'det' }, `${formatTr(n.trajanje)} · ${tempoKm(n.trajanje, n.distanca)} · ${datum(n.start)}${n.naziv ? ' · ' + n.naziv : ''}`)) : '');
  // matrica: redovi distance, kolone: svih vremena + godine
  const dist = DISTANCE_TR.filter(D => rez.ukupno[D]);
  const celija = (m, D, sveVreme) => {
    if (!m || (!m.cisto && !m.sirovo)) return el('td', { class: 'prazno' }, '—');
    const r = m.cisto, razlika = m.sirovo && (!r || m.sirovo.vreme < r.vreme - 0.5);
    return el('td', {}, el('button', { class: 'celija' + (sveVreme ? ' najnovije' : ''), type: 'button', onclick: () => detalji(D, r || m.sirovo, m) },
      el('span', { class: 'vreme' + (r ? '' : ' samo-garmin') }, r ? (PROCENA.has(D) && !r.a.staza ? `(${formatTr(r.vreme, D)})` : formatTr(r.vreme, D)) : '—'),
      r ? el('span', { class: 'tempo' }, tempoKm(r.vreme, D)) : null,
      el('span', { class: 'dat' }, r ? (sveVreme ? datum(r.a.start) : new Date(r.a.start).toLocaleDateString(lokal(), { day: 'numeric', month: 'short' })) : L('samo sumnjivo', 'suspicious only')),
      razlika ? el('span', { class: 'garmin' }, L('sirovo ', 'raw ') + formatTr(m.sirovo.vreme, D)) : null));
  };
  $('#tr-tabela').replaceChildren(el('table', { class: 'rek tr' },
    el('thead', {}, el('tr', {}, el('th', { scope: 'col' }, L('DISTANCA / GODINA', 'DISTANCE / YEAR')),
      el('th', { scope: 'col', class: 'sve' }, L('Rekord', 'All-time')), godine.map(g => el('th', { scope: 'col' }, String(g))))),
    el('tbody', {}, dist.map(D => el('tr', { style: `--c:${BOJE[D]}` },
      el('th', { scope: 'row' }, el('span', { class: 'naz' }, naziv(D)), PROCENA.has(D) ? el('span', { class: 'en', title: L('GPS meri jednom u sekundi uz grešku od par metara: procena, pouzdano samo na stazi (Track Run).', 'GPS records once a second with a few metres of error: an estimate, reliable only in Track Run mode.') }, L('PROCENA', 'ESTIMATE')) : null),
      celija(rez.ukupno[D], D, true), godine.map(g => celija(rez.godine[g][D], D, false)))))));
  // istorija
  $('#tr-istorija').replaceChildren(...rez.istorija.slice(0, 60).map(x => el('li', { style: `--c:${BOJE[x.D]}`, tabindex: '0', role: 'button', onclick: () => detalji(x.D, x, null) },
    el('time', {}, datum(x.a.start)), el('span', { class: 'st' }, naziv(x.D)), el('span', { class: 'ses' }, x.a.naziv || ''),
    el('span', { class: 'vreme' }, formatTr(x.vreme, x.D), el('small', { class: 'tempo' }, x.pre ? `−${formatTr(x.pre - x.vreme, x.D)}` : L('prvi', 'first'))))));
  // isključena
  const isk = aktivnosti.filter(a => iskljucene.has(a.kljuc));
  $('#tr-isk').hidden = !isk.length;
  $('#tr-isk ul').replaceChildren(...isk.map(a => el('li', {}, `${datum(a.start)} · ${a.naziv || ''} · ${km(a.distanca)} km `,
    el('button', { type: 'button', class: 'tekst', onclick: () => { iskljucene.delete(a.kljuc); sacuvajIskljucene(); preracunajTrcanje(); } }, L('vrati', 'include again')))));
}

const naziv = D => (D === 21097.5 ? L('Polumaraton', 'Half marathon') : D === 42195 ? L('Maraton', 'Marathon') : D === 1609.344 ? L('1 milja', '1 mile') : NAZIV_DIST[D]);

function detalji(D, r, m) {
  const dlg = $('#detalji'), s = $('#detalji-sadrzaj');
  s.replaceChildren(); s.style.setProperty('--c', BOJE[D]);
  const a = r.a;
  const blok = (naslov, x, siv) => el('div', { class: 'varijanta' + (siv ? ' siva' : '') },
    el('h4', {}, naslov),
    el('p', { class: 'veliko' }, (PROCENA.has(D) && !x.a.staza ? `(${formatTr(x.vreme, D)})` : formatTr(x.vreme, D)), el('span', { class: 'tempo' }, tempoKm(x.vreme, D))),
    el('p', {}, el('b', {}, datum(x.a.start)), ' ', new Date(x.a.start + x.od * 1000).toLocaleTimeString(lokal(), { hour: '2-digit', minute: '2-digit' }), x.a.naziv ? ' · ' + x.a.naziv : ''),
    el('ul', { class: 'tr-cinj' },
      el('li', {}, L(`Deonica od ${km(x.odM)} do ${km(x.odM + D)} km (trčanje ukupno ${km(x.a.distanca)} km)`, `Segment from km ${km(x.odM)} to ${km(x.odM + D)} (run total ${km(x.a.distanca)} km)`)),
      x.hr ? el('li', {}, L(`Prosečan puls ${x.hr}`, `Average HR ${x.hr}`)) : null,
      x.vis != null ? el('li', {}, L(`Visinska razlika ${x.vis > 0 ? '+' : ''}${x.vis} m`, `Elevation change ${x.vis > 0 ? '+' : ''}${x.vis} m`) + (Math.abs(x.vis) / D > 0.01 ? L(' (nizbrdo/uzbrdo više od 1%)', ' (more than 1% grade)') : '')) : null,
      x.a.traka ? el('li', {}, L('Traka (distanca sa sata, ne GPS)', 'Treadmill (distance from the watch, not GPS)')) : null,
      x.a.staza ? el('li', {}, L('Atletska staza (Track Run)', 'Track run')) : null,
      PROCENA.has(D) && !x.a.staza ? el('li', { class: 'upoz' }, L('(Procena) GPS beleži jednom u sekundi uz grešku od nekoliko metara, pa je na 100 i 200 m greška lako ±1 s. Uzimaju se samo deonice bez GPS skoka, bez nelogične kadence ili snage i sa nagibom do 2%. Pouzdano samo u Track Run modu.', '(Estimate) GPS records once a second with a few metres of error, so 100 and 200 m can easily be off by ±1 s. Only segments with no GPS jump, no illogical cadence or power and a grade up to 2% count. Reliable only in Track Run mode.')) : null,
      x.ispravljeno ? el('li', {}, L('🔧 GPS skok unutar deonice je ispravljen (korak zamenjen brzinom sa sata).', '🔧 A GPS jump inside the segment was repaired (step replaced by the speed the watch measured).')) : null,
      x.sumnjivo ? el('li', { class: 'upoz' }, L('⚠️ U deonici je GPS skok: brzina nemoguća ili mnogo veća od brzine koju je merio sat.', '⚠️ The segment has a GPS glitch: impossible speed, or far faster than the speed the watch measured.')) : null),
    x.a.id ? el('a', { class: 'dugme-link', href: `https://connect.garmin.com/modern/activity/${x.a.id}`, target: '_blank', rel: 'noopener' }, L('↗ Otvori u Garmin Connect-u', '↗ Open in Garmin Connect')) : null,
    siv ? null : el('button', { type: 'button', class: 'uredi', onclick: () => { iskljucene.add(x.a.kljuc); sacuvajIskljucene(); dlg.close(); preracunajTrcanje(); } },
      L('🚫 Isključi ovo trčanje iz rekorda', '🚫 Exclude this run from records')));
  s.append(el('h3', {}, `${naziv(D)} · ${L('trčanje', 'running')}`));
  s.append(blok(L('Rekord (bez GPS skokova)', 'Personal best (no GPS glitches)'), r, false));
  if (m?.sirovo && m.cisto && m.sirovo.vreme < m.cisto.vreme - 0.5) s.append(blok(L('Sirovo, sa GPS skokovima', 'Raw, with GPS glitches'), m.sirovo, true));
  void a;
  dlg.showModal();
}

export function pokreniTrcanje() {
  const cb = $('#tr-traka'); if (!cb) return;
  cb.addEventListener('change', () => { traka = cb.checked; localStorage.setItem(K_TRAKA, traka ? '1' : '0'); preracunajTrcanje(); });
  new MutationObserver(() => rez && crtaj()).observe(document.documentElement, { attributes: true, attributeFilter: ['data-jezik'] });
}
