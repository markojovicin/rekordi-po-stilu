import { pokreniVagu } from './vaga.js';
import { pokreniTrcanje, primiTrcanja, brojTrcanja, ocistiTrcanja } from './trcanje-ui.js';
import { blizuStandarda, izracunajRekorde, oznaciSumnjive, medijaneBazena, formatVreme, oznakaBazena, jeUobicajenBazen,
  STILOVI, DISTANCE, YARD } from './core.js';

const $ = s => document.querySelector(s);
const el = (tag, attrs = {}, ...deca) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') e.className = v; else if (k === 'style') e.style.cssText = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (v !== false && v != null) e.setAttribute(k, v);
  }
  for (const d of deca.flat()) if (d != null) e.append(d.nodeType ? d : document.createTextNode(d));
  return e;
};

// ---------- Jezik (EN / SR) ----------
const KLJUC_JEZIK = 'lapform:jezik';
let jezik = document.documentElement.dataset.jezik === 'sr' ? 'sr' : 'en';
const L = (sr, en) => (jezik === 'sr' ? sr : en);
const lokal = () => (jezik === 'sr' ? 'sr-Latn-RS' : 'en-GB');
const STIL_SR = { slobodno: 'Slobodno', ledno: 'Leđno', prsno: 'Prsno', delfin: 'Delfin', mesovito: 'Mešovito', drill: 'Vežba / mešano', nepoznat: 'Nepoznat' };
const STIL_EN = { slobodno: 'Freestyle', ledno: 'Backstroke', prsno: 'Breaststroke', delfin: 'Butterfly', mesovito: 'IM', drill: 'Drill / mixed', nepoznat: 'Unknown' };
const STIL_KOD = { slobodno: 'FREESTYLE', ledno: 'BACKSTROKE', prsno: 'BREASTSTROKE', delfin: 'BUTTERFLY', mesovito: 'MEDLEY · IM' };
const BOJA = { slobodno: '#00E5FF', ledno: '#38BDF8', prsno: '#10B981', delfin: '#F59E0B', mesovito: '#A855F7' };
const stil = s => (jezik === 'sr' ? STIL_SR : STIL_EN)[s] || s;
const broj = (x, dec = 2) => { const s = String(+(+x).toFixed(dec)); return jezik === 'sr' ? s.replace('.', ',') : s; };
const bazenTxt = oznaka => (jezik === 'sr' ? oznaka : oznaka.replace(',', '.'));
const datum = d => d ? new Date(d).toLocaleDateString(lokal(), { day: 'numeric', month: jezik === 'sr' ? 'numeric' : 'short', year: 'numeric' }) : '?';
const plivanjaTxt = n => L(`${n} ${n % 10 === 1 && n % 100 !== 11 ? 'plivanje' : 'plivanja'}`, `${n} swim${n === 1 ? '' : 's'}`);
const duzinaTxt = n => L(`${n} ${n % 10 === 1 && n % 100 !== 11 ? 'dužina' : (n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14)) ? 'dužine' : 'dužina'}`, `${n} length${n === 1 ? '' : 's'}`);
// Tempo na 100 m (po stvarnoj distanci, i za približne bazene), npr. 1:34
const tempo = (vreme, g, d) => {
  const sek = Math.round(vreme / (g?.priblizno?.[d] || d) * 100);
  return `${Math.floor(sek / 60)}:${String(sek % 60).padStart(2, '0')}`;
};
const tempoTxt = (vreme, g, d) => `${tempo(vreme, g, d)}/100 m`;
const razlogTxt = d => d.kod === 'nula' ? L('vreme 0', 'zero time')
  : d.kod === 'kratka' ? L(`kraća od 70% uobičajenog vremena (${broj(d.med, 1)} s)`, `shorter than 70% of the usual time (${broj(d.med, 1)} s)`)
  : d.kod === 'brza' ? L('brža od svetskog rekorda', 'faster than the world record') : (d.razlog || '');

function postaviJezik(j) {
  jezik = j === 'sr' ? 'sr' : 'en';
  try { localStorage.setItem(KLJUC_JEZIK, jezik); } catch { /* */ }
  globalThis.chrome?.storage?.local?.set({ [KLJUC_JEZIK]: jezik }).catch?.(() => {});
  document.documentElement.dataset.jezik = jezik;
  document.documentElement.lang = jezik === 'sr' ? 'sr-Latn' : 'en';
  document.querySelectorAll('[data-postavi]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.postavi === jezik)));
  $('#zona').setAttribute('aria-label', L('Izaberi ili prevuci Garmin fajl', 'Choose or drop Garmin files'));
  if (rezultat) { osveziInfo(); crtaj(); }
}
document.querySelectorAll('[data-postavi]').forEach(b => b.addEventListener('click', () => postaviJezik(b.dataset.postavi)));

// ---------- Stanje i lokalne ispravke ----------
const KLJUC_ISPRAVKI = 'rekordi-po-stilu:ispravke-bazena';
let plivanja = [];   // { kljuc, id, ime, naziv, start, bazenFit, bazenConnect, jedinica, duzine }
let ispravke = {};
try { ispravke = JSON.parse(localStorage.getItem(KLJUC_ISPRAVKI) || '{}'); } catch { ispravke = {}; }
let rezultat = null, poslednjiUvoz = null, aktivniBazen = null;
// Trajna pravila: "kad Garmin kaže X m (od datuma), bazen je zapravo Y m" – važe i za buduća plivanja.
const KLJUC_PRAVILA = 'rekordi-po-stilu:pravila-bazena';
let pravila = [];
try { pravila = JSON.parse(localStorage.getItem(KLJUC_PRAVILA) || '[]'); if (!Array.isArray(pravila)) pravila = []; } catch { pravila = []; }
const sacuvajPravila = () => localStorage.setItem(KLJUC_PRAVILA, JSON.stringify(pravila));
const ispravnoPravilo = r => r && +r.iz > 0 && +r.u >= 5 && +r.u <= 200;
const normPravilo = r => ({ iz: +r.iz, jedinica: r.jedinica === 'yd' ? 'yd' : 'm', od: /^\d{4}-\d{2}-\d{2}$/.test(r.od || '') ? r.od : '', u: +r.u, uJedinica: r.uJedinica === 'yd' ? 'yd' : 'm' });
function dodajPravilo(r) {
  r = normPravilo(r);
  pravila = pravila.filter(x => !(Math.abs(x.iz - r.iz) < 0.01 && x.jedinica === r.jedinica && x.od === r.od));
  pravila.push(r); sacuvajPravila();
}
const KLJUC_DUZINA = 'rekordi-po-stilu:ispravke-duzina';
let ispravkeDuzina = {};
try { ispravkeDuzina = JSON.parse(localStorage.getItem(KLJUC_DUZINA) || '{}'); } catch { ispravkeDuzina = {}; }
const sacuvajIspravkeDuzina = () => localStorage.setItem(KLJUC_DUZINA, JSON.stringify(ispravkeDuzina));

// ---------- Vodič (Garmin izvoz) ----------
const vodic = $('#vodic');
const otvoriVodic = e => { e?.preventDefault(); e?.stopPropagation(); vodic.showModal(); };
$('#otvori-vodic').addEventListener('click', otvoriVodic);
$('#vodic-link').addEventListener('click', otvoriVodic);
vodic.querySelector('[data-zatvori]').addEventListener('click', () => vodic.close());
vodic.addEventListener('click', e => { if (e.target === vodic) vodic.close(); });

// ---------- Učitavanje ----------
const zona = $('#zona'), ulaz = $('#ulaz');
zona.addEventListener('click', () => ulaz.click());
$('#izaberi-link').addEventListener('click', e => { e.preventDefault(); e.stopPropagation(); ulaz.click(); });
zona.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); ulaz.click(); } });
ulaz.addEventListener('change', () => { if (ulaz.files.length) pokreni([...ulaz.files]); ulaz.value = ''; });
['dragenter', 'dragover'].forEach(t => document.addEventListener(t, e => { e.preventDefault(); zona.classList.add('preko'); }));
['dragleave', 'drop'].forEach(t => document.addEventListener(t, e => { e.preventDefault(); if (t === 'drop' || e.target === document.documentElement) zona.classList.remove('preko'); }));
document.addEventListener('drop', e => { if (document.body.classList.contains('modul-vaga')) return; const f = [...(e.dataTransfer?.files || [])]; if (f.length) pokreni(f); });

let worker;
function pokreni(fajlovi) {
  worker?.terminate();
  worker = new Worker('worker.js');
  $('#napredak').hidden = false; $('#rezultati').hidden = true; $('#greska').hidden = true;
  $('#napredak-tekst').textContent = L('Otvaram fajl…', 'Opening file…');
  worker.onmessage = ({ data }) => {
    if (data.tip === 'napredak') {
      $('#napredak-tekst').textContent = L(`Pregledano ${data.pregledano} aktivnosti, pronađeno ${data.plivanja} plivanja u bazenu i ${data.trcanja || 0} trčanja…`,
        `Checked ${data.pregledano} activities, found ${data.plivanja} pool swims and ${data.trcanja || 0} runs…`);
      $('#napredak-fajl').textContent = data.trenutno || '';
    } else if (data.tip === 'gotovo') {
      $('#napredak').hidden = true;
      primi(data);
    }
  };
  worker.onerror = e => { $('#napredak').hidden = true; prikaziGresku(L('Došlo je do greške pri čitanju: ', 'Something went wrong while reading: ') + (e.message || '?') + L('. Probaj ponovo ili sa drugim fajlom.', '. Try again or with another file.')); };
  worker.postMessage({ fajlovi });
}

function prikaziGresku(t) { const g = $('#greska'); g.textContent = t; g.hidden = false; }

function primi({ plivanja: nova, trcanja = [], connect, greske, pregledano }) {
  const brTr = trcanja.length ? primiTrcanja(trcanja, connect) : brojTrcanja();
  if (trcanja.length) document.body.classList.add('ucitano');
  // Spoji sa podacima iz Garmin Connect-a (pun izvoz): dužina bazena posle ručne izmene i naziv aktivnosti.
  const poId = new Map(connect.map(c => [c.id, c]));
  const vidjeno = new Set(plivanja.map(p => p.kljuc));
  for (const p of nova) {
    if (vidjeno.has(p.kljuc)) continue;
    vidjeno.add(p.kljuc);
    const idIzImena = (p.ime.match(/(\d{8,})/) || [])[1];
    let c = idIzImena && poId.get(idIzImena);
    if (!c && p.start) {
      const t = +p.start;
      c = connect.reduce((best, x) => { const d = Math.abs(x.start - t); return d < 120000 && (!best || d < Math.abs(best.start - t)) ? x : best; }, null);
    }
    plivanja.push({ ...p, id: c?.id || idIzImena || null, naziv: c?.naziv || '', bazenConnect: c?.bazen || null, jedinicaConnect: c?.jedinica });
  }
  plivanja.sort((a, b) => (b.start || 0) - (a.start || 0));
  if (!plivanja.length && brTr) {
    poslednjiUvoz = { pregledano, connect: connect.length, greske: greske.length };
    postaviModul('trcanje'); $('#trcanje').scrollIntoView({ behavior: 'smooth', block: 'start' });
    return;
  }
  if (!plivanja.length) {
    prikaziGresku(pregledano
      ? L(`Pregledao sam ${pregledano} aktivnosti, ali nijedna nije plivanje u bazenu sa zabeleženim dužinama.`, `Checked ${pregledano} activities, but none is a pool swim with recorded lengths.`)
      : L('U ovom fajlu nisam našao nijednu Garmin aktivnost (FIT). Proveri da li je to pravi Garmin izvoz.', 'No Garmin activity (FIT) found in this file. Check that it is a Garmin export.'));
    return;
  }
  poslednjiUvoz = { pregledano, connect: connect.length, greske: greske.length };
  document.body.classList.add('ucitano');
  preracunaj();
  $('#rezultati').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function bazenZa(p) {
  const i = ispravke[p.kljuc];
  if (i) return { bazen: i.jedinica === 'yd' ? i.vrednost * YARD : i.vrednost, jedinica: i.jedinica, izvor: 'ručno' };
  const g = garminBazen(p);
  if (g.bazen) {
    const gPrikaz = g.jedinica === 'yd' ? g.bazen / YARD : g.bazen;
    const r = pravila.filter(x => x.jedinica === g.jedinica && Math.abs(x.iz - gPrikaz) < 0.05 && (!x.od || (p.start && +new Date(p.start) >= Date.parse(x.od))))
      .sort((a, b) => (b.od || '').localeCompare(a.od || ''))[0];
    if (r) return { bazen: r.uJedinica === 'yd' ? r.u * YARD : r.u, jedinica: r.uJedinica, izvor: 'pravilo' };
  }
  return g;
}
function garminBazen(p) {
  if (p.bazenConnect) return { bazen: p.bazenConnect, jedinica: p.jedinicaConnect || p.jedinica, izvor: 'Connect' };
  return { bazen: p.bazenFit, jedinica: p.jedinica, izvor: 'sat' };
}

function preracunaj() {
  const ulazi = plivanja.map(p => ({ ...p, ...bazenZa(p), original: p.duzine, duzine: ispravkeDuzina[p.kljuc] || p.duzine, ispravljeno: !!ispravkeDuzina[p.kljuc] }));
  const med = medijaneBazena(ulazi);
  let sumnjivih = 0;
  for (const u of ulazi) if (u.bazen) sumnjivih += oznaciSumnjive(u.duzine, u.bazen, med[oznakaBazena(u.bazen, u.jedinica)]).filter(d => d.sumnjiva).length;
  rezultat = { rekordi: izracunajRekorde(ulazi), ulazi, med, sumnjivih };
  osveziInfo();
  crtaj();
}

function osveziInfo() {
  if (!rezultat || !poslednjiUvoz) return;
  const isp = rezultat.ulazi.filter(u => u.ispravljeno).length;
  const info = $('#info'); info.replaceChildren(...[
    L('ANALIZIRANO: ', 'ANALYSED: '), el('b', {}, plivanjaTxt(rezultat.ulazi.length)),
    ` · ${poslednjiUvoz.pregledano} ${L('aktivnosti', 'activities')}`,
    rezultat.sumnjivih ? [' · ', el('span', { class: 'z' }, L(`${rezultat.sumnjivih} sumnjivih dužina filtrirano`, `${rezultat.sumnjivih} suspicious lengths filtered`))] : null,
    isp ? ` · ✏️ ${isp} ${L('ispravljeno', 'corrected')}` : null,
    poslednjiUvoz.greske ? ` · ${poslednjiUvoz.greske} ${L('fajlova nečitljivo', 'unreadable files')}` : null].flat().filter(x => x != null));
}

// ---------- Prikaz ----------
const kategorije = () => Object.entries(rezultat.rekordi)
  .filter(([, g]) => Object.keys(g.rekordi).length)
  .sort((a, b) => b[1].brojPlivanja - a[1].brojPlivanja);

function crtaj() {
  $('#rezultati').hidden = false;
  const kat = kategorije();
  if (!kat.some(([k]) => k === aktivniBazen)) aktivniBazen = kat[0]?.[0] ?? null;
  // Tabovi za dužine bazena
  const tabovi = $('#tabovi'); tabovi.replaceChildren();
  tabovi.hidden = kat.length === 0;
  for (const [oznaka, g] of kat) {
    tabovi.append(el('button', { role: 'tab', type: 'button', 'aria-selected': String(oznaka === aktivniBazen), onclick: () => { aktivniBazen = oznaka; crtaj(); } },
      L(`Bazen ${bazenTxt(oznaka)}`, `${bazenTxt(oznaka)} pool`), el('small', {}, String(g.brojPlivanja))));
  }
  // Tabele (sve, prikazana samo aktivna; štampa prikazuje sve)
  const kont = $('#tabele'); kont.replaceChildren();
  kont.hidden = !kat.length;
  if (!kat.length) {
    $('#kartice').replaceChildren(el('p', { class: 'legenda' }, L('Nema nijednog rekorda: ni u jednom plivanju nema dovoljno uzastopnih dužina istog stila za 50 m ili više.', 'No records yet: no swim has enough consecutive lengths of one stroke for 50 m or more.')));
  }
  for (const [oznaka, g] of kat) {
    const dist = DISTANCE.filter(d => STILOVI.some(s => g.rekordi[s]?.[d]));
    const stilovi = STILOVI.filter(s => g.rekordi[s]);
    const najnoviji = Math.max(...stilovi.flatMap(s => Object.values(g.rekordi[s]).map(r => +(r.cist?.start || 0))));
    const tabela = el('table', { class: 'rek' },
      el('thead', {}, el('tr', {}, el('th', { scope: 'col' }, L('STIL / DISTANCA', 'STROKE / DISTANCE')),
        dist.map(d => el('th', { scope: 'col' }, `${d} m`, g.priblizno?.[d] ? el('small', { class: 'stv' }, L(`stvarno ${broj(g.priblizno[d], 1)} m`, `actual ${broj(g.priblizno[d], 1)} m`)) : null)))),
      el('tbody', {}, stilovi.map(s => el('tr', { style: `--c:${BOJA[s]}` },
        el('th', { scope: 'row' }, el('span', { class: 'naz' }, stil(s)), el('span', { class: 'en' }, jezik === 'sr' ? STIL_KOD[s] : (s === 'mesovito' ? 'MEDLEY' : ''))),
        dist.map(d => {
          const r = g.rekordi[s]?.[d];
          if (!r) return el('td', { class: 'prazno' }, '—');
          const razlika = r.garmin && (!r.cist || r.garmin.vreme < r.cist.vreme - 0.004);
          const nov = r.cist && +r.cist.start === najnoviji;
          return el('td', {}, el('button', { class: 'celija' + (nov ? ' najnovije' : ''), type: 'button', onclick: () => detalji(oznaka, s, d, r), title: L('Prikaži dužine', 'Show lengths') },
            el('span', { class: 'vreme' + (r.cist ? '' : ' samo-garmin') }, r.cist ? formatVreme(r.cist.vreme) : '—'),
            r.cist ? el('span', { class: 'tempo' }, tempoTxt(r.cist.vreme, g, d)) : null,
            el('span', { class: 'dat' }, r.cist ? datum(r.cist.start) : L('samo sumnjive', 'suspicious only')),
            razlika ? el('span', { class: 'garmin' }, 'Garmin ' + formatVreme(r.garmin.vreme)) : null));
        }))))
    );
    kont.append(el('section', { class: 'bazen', hidden: oznaka !== aktivniBazen ? '' : null, 'data-kat': oznaka },
      el('h3', { class: 'naslov-stampa' }, L(`Bazen ${bazenTxt(oznaka)} · ${plivanjaTxt(g.brojPlivanja)}`, `${bazenTxt(oznaka)} pool · ${plivanjaTxt(g.brojPlivanja)}`)),
      g.priblizno ? el('p', { class: 'napomena-bazen' }, L(`Bazen nije standardne dužine, pa su distance približne: broji se isti broj dužina kao u bazenu od ${blizuStandarda(g.bazen, g.jedinica)} m, a ispod svake distance piše stvarna.`,
        `Non-standard pool, so distances are approximate: the same number of lengths as in a ${blizuStandarda(g.bazen, g.jedinica)} m pool is counted, and the actual distance is shown under each one.`)) : null,
      el('div', { class: 'skrol' }, tabela)));
  }
  if (aktivniBazen) { crtajKartice(aktivniBazen); crtajNajduze(aktivniBazen); crtajIstoriju(aktivniBazen); }
  else $('#najduze').hidden = true;
  $('#istorija').hidden = !aktivniBazen;
  crtajPlivanja();
}

// Pet kartica: najbolje vreme po stilu (100 m ako postoji, inače najkraća distanca sa rekordom).
function crtajKartice(oznaka) {
  const g = rezultat.rekordi[oznaka];
  const box = $('#kartice'); box.replaceChildren();
  for (const s of STILOVI) {
    const po = g.rekordi[s] || {};
    const dists = DISTANCE.filter(d => po[d]?.cist);
    const d = dists.includes(100) ? 100 : dists[0];
    const r = d && po[d];
    box.append(el('button', { class: 'stil-k' + (r ? '' : ' prazna'), type: 'button', style: `--c:${BOJA[s]}`, disabled: r ? null : '', onclick: r ? () => detalji(oznaka, s, d, r) : null },
      el('span', { class: 'naz' }, stil(s)), el('span', { class: 'en' }, jezik === 'sr' ? STIL_KOD[s] : (s === 'mesovito' ? 'INDIVIDUAL MEDLEY' : '\u00a0')),
      el('span', { class: 'vreme' }, r ? formatVreme(r.cist.vreme) : '—'),
      r ? el('span', { class: 'tempo' }, tempoTxt(r.cist.vreme, g, d)) : null,
      el('span', { class: 'meta' }, r ? `${d} m · ${datum(r.cist.start)}` + (dists.length > 1 ? ` · ${dists.length} PB` : '') : L('još nema rekorda', 'no record yet'))));
  }
}

// Najduže plivanje bez pauze (svi stilovi zajedno), klik otvara te dužine u editoru.
function crtajNajduze(oznaka) {
  const g = rezultat.rekordi[oznaka], n = g.najduze, box = $('#najduze');
  box.hidden = !n; if (!n) return;
  const jed = g.jedinica === 'yd' ? 'yd' : 'm';
  const met = g.jedinica === 'yd' ? Math.round(n.metri / YARD) : n.metri;
  const sek = Math.round(n.vreme / (n.stvarno || n.metri) * 100);
  box.replaceChildren(el('button', { class: 'najduze-k', type: 'button', onclick: () => otvoriEditor(n.kljuc, n.od, n.n), title: L('Prikaži dužine', 'Show lengths') },
    el('span', { class: 'naz' }, L('Najduže bez pauze', 'Longest non-stop swim')),
    el('span', { class: 'vel' }, `${broj(met, 1)} ${jed}`),
    el('span', { class: 'det' }, `${formatVreme(n.vreme)} · ${Math.floor(sek / 60)}:${String(sek % 60).padStart(2, '0')}/100 m · ${duzinaTxt(n.n)}` +
      (n.stvarno ? L(` · stvarno ${broj(n.stvarno, 1)} m`, ` · actual ${broj(n.stvarno, 1)} m`) : '') + ` · ${datum(n.start)}`),
    n.sumnjivih ? el('span', { class: 'upoz' }, L(`⚠️ ${n.sumnjivih} sumnjivih dužina u nizu, proveri u editoru`, `⚠️ ${n.sumnjivih} suspicious lengths inside, check in the editor`)) : null));
}

function crtajIstoriju(oznaka) {
  const g = rezultat.rekordi[oznaka];
  const svi = [];
  for (const s of STILOVI) for (const d of DISTANCE) { const r = g.rekordi[s]?.[d]; if (r?.cist) svi.push({ s, d, r }); }
  svi.sort((a, b) => +b.r.cist.start - +a.r.cist.start || a.d - b.d);
  const lista = $('#istorija-lista'); lista.replaceChildren();
  for (const { s, d, r } of svi) {
    const p = rezultat.ulazi.find(u => u.start && +u.start === +r.cist.start) || {};
    lista.append(el('li', { style: `--c:${BOJA[s]}`, tabindex: '0', role: 'button', onclick: () => detalji(oznaka, s, d, r), onkeydown: e => { if (e.key === 'Enter') detalji(oznaka, s, d, r); } },
      el('time', { datetime: new Date(r.cist.start).toISOString() }, datum(r.cist.start)),
      el('span', { class: 'st' }, stil(s)), el('span', { class: 'd' }, `${d} m`),
      el('span', { class: 'ses' }, p.naziv || ''), el('span', { class: 'vreme' }, formatVreme(r.cist.vreme), el('small', { class: 'tempo' }, tempoTxt(r.cist.vreme, g, d)))));
  }
  const posl = svi[0] && Math.floor((Date.now() - +svi[0].r.cist.start) / 86400000);
  $('#istorija-pod').textContent = svi.length
    ? L(`${svi.length} rekorda u bazenu ${bazenTxt(oznaka)}, najnoviji prvi. Poslednji rekord pre ${posl} dana.`, `${svi.length} personal bests in the ${bazenTxt(oznaka)} pool, newest first. Last PB ${posl} day${posl === 1 ? '' : 's'} ago.`)
    : '';
}

function crtajPlivanja() {
  const lista = $('#lista-plivanja'); lista.replaceChildren();
  crtajMasovno();
  const cudna = rezultat.ulazi.filter(p => p.bazen && !jeUobicajenBazen(p.bazen, p.jedinica));
  const upoz = $('#upozorenje');
  upoz.replaceChildren();
  if (cudna.length) {
    const poDuzini = {};
    for (const p of cudna) (poDuzini[bazenTxt(oznakaBazena(p.bazen, p.jedinica))] ||= []).push(p);
    upoz.append(el('strong', {}, L('⚠️ Bazen neobične dužine: ', '⚠️ Unusual pool length: ')),
      Object.entries(poDuzini).map(([k, v]) => `${k} (${v.length}×)`).join(', ') + '. ',
      L('Ako je sat bio pogrešno podešen (npr. piše 21 m, a bazen je 25 m), ', 'If the watch was set wrong (e.g. it says 21 m but the pool is 25 m), '),
      el('a', { href: '#cudni', onclick: () => { $('#cudni').open = true; } }, L('ispravi dužinu ispod', 'fix the length below')), '.');
    upoz.hidden = false;
  } else upoz.hidden = true;
  const cudniUl = $('#cudni ul'); cudniUl.replaceChildren();
  $('#cudni').hidden = !cudna.length;
  const sortirana = [...rezultat.ulazi].sort((a, b) => (jeUobicajenBazen(a.bazen, a.jedinica) - jeUobicajenBazen(b.bazen, b.jedinica)) || ((b.start || 0) - (a.start || 0)));
  const izvorTxt = { 'ručno': L('ispravljeno ručno', 'corrected by hand'), pravilo: L('po tvom pravilu za bazen', 'by your pool rule'), Connect: L('iz Garmin Connect-a', 'from Garmin Connect'), sat: L('sa sata', 'from the watch') };
  for (const p of sortirana) {
    const cudan = p.bazen && !jeUobicajenBazen(p.bazen, p.jedinica);
    const akt = p.duzine.filter(d => d.aktivna).length;
    const vrednost = p.jedinica === 'yd' ? +(p.bazen / YARD).toFixed(2) : +(+p.bazen).toFixed(2);
    const stavka = () => {
      const inp = el('input', { type: 'number', inputmode: 'decimal', min: '5', max: '200', step: '0.5', value: vrednost, 'aria-label': L('Dužina bazena', 'Pool length') });
      const jed = el('select', { 'aria-label': L('Jedinica', 'Unit') }, el('option', { value: 'm' }, 'm'), el('option', { value: 'yd' }, 'yd'));
      jed.value = p.jedinica;
      const sacuvaj = () => {
        const v = parseFloat(String(inp.value).replace(',', '.'));
        if (!(v >= 5 && v <= 200)) { inp.classList.add('lose'); return; }
        ispravke[p.kljuc] = { vrednost: v, jedinica: jed.value };
        localStorage.setItem(KLJUC_ISPRAVKI, JSON.stringify(ispravke));
        preracunaj();
      };
      const vrati = ispravke[p.kljuc] ? el('button', { class: 'tekst', type: 'button', onclick: () => { delete ispravke[p.kljuc]; localStorage.setItem(KLJUC_ISPRAVKI, JSON.stringify(ispravke)); preracunaj(); } }, L('vrati', 'reset')) : null;
      return el('li', { class: cudan ? 'cudan' : '' },
        el('div', { class: 'opis' }, el('b', {}, datum(p.start)), ' ', p.naziv || '',
          p.ispravljeno ? el('span', { class: 'oznaka-isp' }, L(' ✏️ dužine ispravljene', ' ✏️ lengths corrected')) : null, el('br'),
          el('small', {}, `${duzinaTxt(akt)} · ${L('bazen', 'pool')} ${bazenTxt(oznakaBazena(p.bazen, p.jedinica))} (${izvorTxt[p.izvor] || p.izvor})`)),
        el('div', { class: 'ispravka' }, inp, jed, el('button', { type: 'button', onclick: sacuvaj }, L('Ispravi', 'Set')), vrati,
          el('button', { class: 'uredi', type: 'button', onclick: () => otvoriEditor(p.kljuc) }, L('✏️ Uredi dužine', '✏️ Edit lengths'))));
    };
    lista.append(stavka());
    if (cudan) cudniUl.append(stavka());
  }
}

function crtajMasovno() {
  const box = $('#masovno'); box.replaceChildren();
  const kat = {};
  for (const p of rezultat.ulazi) { const g = garminBazen(p); if (g.bazen) (kat[oznakaBazena(g.bazen, g.jedinica)] ||= { g, n: 0 }).n++; }
  const izbor = el('select', { 'aria-label': L('Bazen po Garmin-u', 'Pool according to Garmin') }, Object.entries(kat).sort((a, b) => b[1].n - a[1].n).map(([k, v]) => el('option', { value: k }, `${bazenTxt(k)} (${plivanjaTxt(v.n)})`)));
  const od = el('input', { type: 'date', 'aria-label': L('Od datuma', 'From date') });
  const nova = el('input', { type: 'number', inputmode: 'decimal', min: '5', max: '200', step: '0.1', placeholder: L('npr. 20,5', 'e.g. 20.5'), 'aria-label': L('Stvarna dužina bazena', 'Actual pool length') });
  const jed = el('select', { 'aria-label': L('Jedinica', 'Unit') }, el('option', { value: 'm' }, 'm'), el('option', { value: 'yd' }, 'yd'));
  const primeni = () => {
    const v = parseFloat(String(nova.value).replace(',', '.'));
    if (!(v >= 5 && v <= 200)) { nova.classList.add('lose'); return; }
    const { g } = kat[izbor.value];
    dodajPravilo({ iz: +(g.jedinica === 'yd' ? g.bazen / YARD : g.bazen).toFixed(2), jedinica: g.jedinica, od: od.value, u: v, uJedinica: jed.value });
    porukaIsp(L(`Zapamćeno: kad Garmin kaže ${bazenTxt(izbor.value)}${od.value ? ' (od ' + datum(od.value) + ')' : ''}, bazen je ${broj(v)} ${jed.value}. Važi i za sva buduća plivanja.`,
      `Saved: when Garmin says ${bazenTxt(izbor.value)}${od.value ? ' (from ' + datum(od.value) + ')' : ''}, the pool is ${broj(v)} ${jed.value}. Applies to all future swims too.`));
    preracunaj();
  };
  box.append(el('b', {}, L('Moji bazeni – kad Garmin kaže ', 'My pools – when Garmin says ')), izbor, L(' od datuma ', ' from '), od, L(' → stvarno ', ' → actually '), nova, jed, el('button', { type: 'button', onclick: primeni }, L('Zapamti', 'Save')));
  if (pravila.length) {
    const lista = el('div', { class: 'pravila' }, el('span', {}, L('Zapamćeno: ', 'Saved: ')));
    pravila.forEach((r, k) => lista.append(el('span', { class: 'pravilo' },
      `Garmin ${broj(r.iz)} ${r.jedinica}${r.od ? L(' od ', ' from ') + datum(r.od) : ''} → ${broj(r.u)} ${r.uJedinica} `,
      el('button', { type: 'button', title: L('Obriši pravilo', 'Delete rule'), onclick: () => { pravila.splice(k, 1); sacuvajPravila(); preracunaj(); } }, '✕'))));
    box.append(lista);
  }
}

function detalji(oznaka, s, dist, r) {
  const dlg = $('#detalji');
  const sadrzaj = $('#detalji-sadrzaj'); sadrzaj.replaceChildren();
  sadrzaj.style.setProperty('--c', BOJA[s]);
  sadrzaj.append(el('h3', {}, `${stil(s)} ${dist} m · ${L('bazen', 'pool')} ${bazenTxt(oznaka)}`));
  const blok = (naslov, x, garmin) => {
    if (!x) return el('div', { class: 'varijanta' }, el('h4', {}, naslov), el('p', {}, L('Nema niza bez sumnjivih dužina.', 'No run without suspicious lengths.')));
    const p = rezultat.ulazi.find(u => u.kljuc && x.start && +u.start === +x.start) || {};
    return el('div', { class: 'varijanta' + (garmin ? ' siva' : '') },
      el('h4', {}, naslov),
      el('p', { class: 'veliko' }, formatVreme(x.vreme), el('span', { class: 'tempo' }, tempoTxt(x.vreme, rezultat.rekordi[oznaka], dist))),
      el('p', {}, el('b', {}, datum(x.start)), x.start ? L(' u ', ' at ') + new Date(x.start).toLocaleTimeString(lokal(), { hour: '2-digit', minute: '2-digit' }) : '', p.naziv ? ' · ' + p.naziv : ''),
      el('ol', { class: 'duzine' }, x.duzine.map(d => el('li', { class: d.sumnjiva ? 'sumnjiva' : '' },
        el('span', { class: 't' }, formatVreme(d.t)),
        s === 'mesovito' ? el('span', { class: 's' }, stil(d.stil)) : null,
        d.izmena ? el('span', { class: 's' }, '✏️') : null,
        d.sumnjiva ? el('span', { class: 'r' }, '⚠️ ' + razlogTxt(d)) : null))),
      el('button', { class: 'uredi', type: 'button', onclick: () => { dlg.close(); otvoriEditor(x.kljuc, x.od, x.duzine.length); } }, L('✏️ Uredi dužine ovog plivanja', '✏️ Edit lengths of this swim')));
  };
  sadrzaj.append(blok(L('Rekord (bez sumnjivih dužina)', 'Personal best (no suspicious lengths)'), r.cist, false));
  if (r.garmin && (!r.cist || r.garmin.vreme < r.cist.vreme - 0.004)) sadrzaj.append(blok(L('Po Garminu (sa sumnjivim dužinama)', 'Garmin raw (with suspicious lengths)'), r.garmin, true));
  dlg.showModal();
}
$('#zatvori').addEventListener('click', () => $('#detalji').close());
$('#detalji').addEventListener('click', e => { if (e.target.id === 'detalji') e.target.close(); });

// ---------- Editor dužina (lažni okret / propušten okret / pogrešan stil) ----------
const STIL_OPCIJE = ['slobodno', 'ledno', 'prsno', 'delfin', 'drill', 'nepoznat'];
let ed = null; // { kljuc, duzine: [...], oznacene: Set, istakni: [od, do] }

function citajVreme(t) {
  const s = String(t).trim().replace(',', '.');
  const m = s.match(/^(?:(\d+):)?(\d+(?:\.\d*)?)$/);
  if (!m) return NaN;
  return (m[1] ? +m[1] * 60 : 0) + +m[2];
}

function otvoriEditor(kljuc, od = null, n = 0) {
  const u = rezultat.ulazi.find(x => x.kljuc === kljuc);
  if (!u) return;
  ed = { kljuc, u, duzine: u.duzine.map(d => ({ aktivna: d.aktivna, stil: d.stil, t: d.t, ...(d.z ? { z: d.z } : {}), ...(d.izmena ? { izmena: true, napomena: d.napomena } : {}), ...(d.potvrdjena ? { potvrdjena: true } : {}) })), oznacene: new Set(), istakni: od == null ? null : [od, od + n - 1] };
  crtajEditor();
  $('#editor').showModal();
  if (od != null) $('#editor .red.istaknut')?.scrollIntoView({ block: 'center' });
}

function crtajEditor() {
  const { u } = ed;
  const oz = oznakaBazena(u.bazen, u.jedinica);
  $('#editor-naslov').textContent = `${datum(u.start)} ${u.naziv || ''} · ${L('bazen', 'pool')} ${bazenTxt(oz)}`;
  const d = oznaciSumnjive(ed.duzine, u.bazen, rezultat.med[oz]);
  const akt = ed.duzine.filter(x => x.aktivna);
  const n = d.filter(x => x.sumnjiva).length;
  $('#editor-zbir').textContent = `${duzinaTxt(akt.length)} = ${broj(akt.length * (u.jedinica === 'yd' ? u.bazen / YARD : u.bazen), 1)} ${u.jedinica} · ${L('plivanje', 'swimming')} ${formatVreme(akt.reduce((a, x) => a + x.t, 0))}` +
    (n ? ` · ⚠️ ${n} ${L('sumnjivih', 'suspicious')}` : '');
  const lista = $('#editor-lista'); lista.replaceChildren();
  let br = 0;
  d.forEach((x, i) => {
    const ist = ed.istakni && i >= ed.istakni[0] && i <= ed.istakni[1];
    if (!x.aktivna) {
      lista.append(el('div', { class: 'red pauza' + (ist ? ' istaknut' : '') }, el('span', { class: 'br' }, ''), el('span', { class: 'pz' }, `${L('pauza', 'rest')} ${formatVreme(x.t)}`)));
      return;
    }
    br++;
    const cb = el('input', { type: 'checkbox', 'aria-label': L(`Označi dužinu ${br}`, `Select length ${br}`) });
    cb.checked = ed.oznacene.has(i);
    cb.addEventListener('change', () => { cb.checked ? ed.oznacene.add(i) : ed.oznacene.delete(i); osveziDugmad(); });
    const vr = el('input', { class: 'vr', type: 'text', inputmode: 'decimal', value: formatVreme(x.t), 'aria-label': L(`Vreme dužine ${br}`, `Time of length ${br}`) });
    vr.addEventListener('change', () => {
      const t = citajVreme(vr.value);
      if (!(t > 0 && t < 3600)) { vr.classList.add('lose'); return; }
      ed.duzine[i].t = Math.round(t * 100) / 100; ed.duzine[i].izmena = true; ed.duzine[i].napomena = L('vreme ručno promenjeno', 'time changed by hand'); crtajEditor();
    });
    const st = el('select', { 'aria-label': L(`Stil dužine ${br}`, `Stroke of length ${br}`) }, STIL_OPCIJE.map(v => el('option', { value: v }, stil(v))));
    st.value = STIL_OPCIJE.includes(x.stil) ? x.stil : 'drill';
    st.addEventListener('change', () => { ed.duzine[i].stil = st.value; ed.duzine[i].izmena = true; ed.duzine[i].napomena = L('stil ručno promenjen', 'stroke changed by hand'); crtajEditor(); });
    const potvrdi = (x.sumnjiva || ed.duzine[i].potvrdjena) ? el('button', { class: 'potvrdi', type: 'button', title: L('Dužina je stvarna (npr. sprint), nije greška sata', 'The length is real (e.g. a sprint), not a watch error'),
      onclick: e => { e.preventDefault(); const dd = ed.duzine[i]; if (dd.potvrdjena) delete dd.potvrdjena; else dd.potvrdjena = true; crtajEditor(); } },
      ed.duzine[i].potvrdjena ? L('↩ poništi potvrdu', '↩ undo') : L('✓ stvarna dužina', '✓ real length')) : null;
    lista.append(el('label', { class: 'red' + (x.sumnjiva ? ' sumnjiva' : '') + (ist ? ' istaknut' : '') + (ed.duzine[i].izmena ? ' izmenjena' : '') + (ed.duzine[i].potvrdjena ? ' potvrdjena' : '') },
      cb, el('span', { class: 'br' }, br + '.'), vr, st, potvrdi,
      el('span', { class: 'nap' }, [x.sumnjiva ? '⚠️ ' + razlogTxt(x) : '', ed.duzine[i].potvrdjena ? L('✓ potvrđeno kao stvarna dužina', '✓ confirmed as a real length') : '', ed.duzine[i].izmena ? '✏️ ' + (ed.duzine[i].napomena || L('izmenjeno', 'edited')) : ''].filter(Boolean).join(' · '))));
  });
  osveziDugmad();
}

function osveziDugmad() {
  const sel = [...ed.oznacene].sort((a, b) => a - b);
  const uzastopne = sel.length >= 2 && sel.every((v, k) => k === 0 || v === sel[k - 1] + 1) && sel.every(i => ed.duzine[i].aktivna);
  $('#ed-spoji').disabled = !uzastopne;
  $('#ed-podeli').disabled = !(sel.length === 1 && ed.duzine[sel[0]].aktivna);
  $('#ed-pomoc').textContent = sel.length === 0 ? L('Označi dužine kvadratićem. Vreme i stil možeš i direktno da menjaš.', 'Tick lengths to select them. You can also edit time and stroke directly.')
    : uzastopne ? L(`Spoji ${sel.length} dužine u jednu (lažni okret).`, `Merge ${sel.length} lengths into one (false turn).`)
    : sel.length === 1 ? L('Podeli ovu dužinu na dve (propušten okret).', 'Split this length in two (missed turn).')
    : L('Za spajanje označi uzastopne dužine (bez pauze između).', 'To merge, select consecutive lengths (no rest in between).');
}

$('#ed-spoji').addEventListener('click', () => {
  const sel = [...ed.oznacene].sort((a, b) => a - b);
  const t = Math.round(sel.reduce((a, i) => a + ed.duzine[i].t, 0) * 100) / 100;
  const zs = sel.map(i => ed.duzine[i].z); const z = zs.every(v => v > 0) ? zs.reduce((a, v) => a + v, 0) : 0;
  ed.duzine.splice(sel[0], sel.length, { aktivna: true, stil: ed.duzine[sel[0]].stil, t, ...(z ? { z } : {}), izmena: true, napomena: L('spojeno ', 'merged ') + sel.map(i => formatVreme(ed.duzine[i].t)).join(' + ') });
  ed.oznacene.clear(); ed.istakni = null; crtajEditor();
});
$('#ed-podeli').addEventListener('click', () => {
  const i = [...ed.oznacene][0], x = ed.duzine[i];
  const a = Math.round(x.t * 50) / 100, b = Math.round((x.t - a) * 100) / 100;
  const nap = L('podeljeno iz ', 'split from ') + formatVreme(x.t);
  ed.duzine.splice(i, 1, { aktivna: true, stil: x.stil, t: a, izmena: true, napomena: nap }, { aktivna: true, stil: x.stil, t: b, izmena: true, napomena: nap });
  ed.oznacene.clear(); ed.istakni = null; crtajEditor();
});
$('#ed-original').addEventListener('click', () => {
  ed.duzine = ed.u.original.map(d => ({ ...d })); ed.oznacene.clear(); crtajEditor();
});
$('#ed-otkazi').addEventListener('click', () => $('#editor').close());
$('#ed-sacuvaj').addEventListener('click', () => {
  const orig = JSON.stringify(ed.u.original.map(d => [d.aktivna, d.stil, d.t, !!d.potvrdjena]));
  const nove = JSON.stringify(ed.duzine.map(d => [d.aktivna, d.stil, d.t, !!d.potvrdjena]));
  if (orig === nove) delete ispravkeDuzina[ed.kljuc]; else ispravkeDuzina[ed.kljuc] = ed.duzine;
  sacuvajIspravkeDuzina();
  $('#editor').close();
  const pre = snimakRekorda();
  preracunaj();
  const posle = snimakRekorda(), promene = [];
  for (const k of new Set([...Object.keys(pre), ...Object.keys(posle)])) if (pre[k]?.t !== posle[k]?.t) promene.push(`${(pre[k] || posle[k]).opis}: ${pre[k]?.t || '—'} → ${posle[k]?.t || '—'}`);
  porukaIsp(promene.length
    ? L(`✓ Sačuvano i preračunato. Promenjeni rekordi: ${promene.join(' · ')}`, `✓ Saved and recalculated. Changed records: ${promene.join(' · ')}`)
    : L('✓ Sačuvano i preračunato. Nijedan rekord se nije promenio: izmenjene dužine nisu deo nekog rekorda (ili su i dalje sumnjive – tada ih označi sa „✓ stvarna dužina”).',
        '✓ Saved and recalculated. No record changed: the edited lengths are not part of a record (or are still suspicious – then mark them “✓ real length”).'));
  $('#isp-poruka').scrollIntoView({ behavior: 'smooth', block: 'center' });
});

function snimakRekorda() {
  const o = {};
  for (const [kat, g] of Object.entries(rezultat?.rekordi || {})) for (const [st, po] of Object.entries(g.rekordi)) for (const [d, r] of Object.entries(po))
    if (r.cist) o[`${kat}|${st}|${d}`] = { t: formatVreme(r.cist.vreme), opis: `${stil(st)} ${d} m (${bazenTxt(kat)})` };
  return o;
}
$('#osvezi').addEventListener('click', () => {
  if (document.body.classList.contains('ekstenzija')) { $('#ucitaj-garmin').click(); $('#ext-status').scrollIntoView({ behavior: 'smooth', block: 'center' }); }
  else $('#ulaz').click();
});

// ---------- Uvoz / izvoz ispravki (JSON) ----------
const porukaIsp = t => { const e = $('#isp-poruka'); e.textContent = t; e.hidden = !t; };
$('#izvezi-isp').addEventListener('click', () => {
  const n = new Set([...Object.keys(ispravkeDuzina), ...Object.keys(ispravke)]).size;
  if (!n && !pravila.length) { porukaIsp(L('Još nemaš nijednu ispravku za izvoz.', 'You have no corrections to export yet.')); return; }
  const blob = new Blob([JSON.stringify({ format: 'rekordi-po-stilu-ispravke', verzija: 1, napravljeno: new Date().toISOString(), ispravke: ispravkeDuzina, bazeni: ispravke, pravila })], { type: 'application/json' });
  const a = el('a', { href: URL.createObjectURL(blob), download: 'lapform-ispravke.json' }); document.body.append(a); a.click(); a.remove();
  porukaIsp(L(`Sačuvano: ispravke za ${plivanjaTxt(n)}.`, `Saved: corrections for ${plivanjaTxt(n)}.`));
});
$('#uvezi-isp').addEventListener('click', () => $('#ulaz-isp').click());
$('#ulaz-isp').addEventListener('change', async () => {
  const f = $('#ulaz-isp').files[0]; $('#ulaz-isp').value = '';
  if (!f) return;
  try {
    const j = JSON.parse(await f.text());
    if (j.format !== 'rekordi-po-stilu-ispravke' || typeof j !== 'object' || (!j.ispravke && !j.bazeni && !j.pravila)) throw new Error(L('nije fajl sa ispravkama', 'not a corrections file'));
    let nb = 0;
    for (const [k, v] of Object.entries(j.bazeni || {})) {
      if (!v || !(+v.vrednost >= 5 && +v.vrednost <= 200)) continue;
      ispravke[k] = { vrednost: +v.vrednost, jedinica: v.jedinica === 'yd' ? 'yd' : 'm' }; nb++;
    }
    if (nb) localStorage.setItem(KLJUC_ISPRAVKI, JSON.stringify(ispravke));
    let np = 0;
    for (const r of Array.isArray(j.pravila) ? j.pravila : []) if (ispravnoPravilo(r)) { dodajPravilo(r); np++; }
    let n = 0, nadjeno = 0;
    const kljucevi = new Set(plivanja.map(p => p.kljuc));
    for (const [k, v] of Object.entries(j.ispravke || {})) {
      if (!Array.isArray(v) || !v.every(d => typeof d.t === 'number' && typeof d.aktivna === 'boolean' && typeof d.stil === 'string')) continue;
      ispravkeDuzina[k] = v.map(d => ({ aktivna: d.aktivna, stil: d.stil, t: d.t, ...(d.izmena ? { izmena: true, napomena: String(d.napomena || '') } : {}), ...(d.potvrdjena ? { potvrdjena: true } : {}) }));
      n++; if (kljucevi.has(k)) nadjeno++;
    }
    sacuvajIspravkeDuzina();
    const delovi = [n ? L(`ispravke dužina za ${plivanjaTxt(n)}`, `length fixes for ${plivanjaTxt(n)}`) : '', nb ? L(`dužina bazena za ${plivanjaTxt(nb)}`, `pool length for ${plivanjaTxt(nb)}`) : '', np ? L(`pravila za bazene: ${np}`, `pool rules: ${np}`) : ''].filter(Boolean);
    porukaIsp(L('Uvezeno: ', 'Imported: ') + (delovi.join(', ') || '0') + (plivanja.length
      ? (n ? L(` (${nadjeno} u učitanim podacima).`, ` (${nadjeno} in the loaded data).`) : '.') + L(' Rekordi su preračunati.', ' Records recalculated.')
      : L('. Primeniće se kad učitaš svoja plivanja.', '. They will apply when you load your swims.')));
    if (plivanja.length) preracunaj();
  } catch (e) { porukaIsp(L('Ovaj fajl ne mogu da uvezem: ', 'Cannot import this file: ') + e.message + '.'); }
});

// ---------- PB kartica (PNG 1080×1350) i PDF ----------
$('#slika').addEventListener('click', async () => {
  const c = await nacrtajKarticu();
  const blob = await new Promise(r => c.toBlob(r, 'image/png'));
  const ime = `lapform-${(aktivniBazen || 'pb').replace(/[ ,]/g, '')}.png`;
  const fajl = new File([blob], ime, { type: 'image/png' });
  if (navigator.canShare?.({ files: [fajl] }) && matchMedia('(pointer:coarse)').matches) {
    try { await navigator.share({ files: [fajl], title: 'LAPFORM' }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  const a = el('a', { href: URL.createObjectURL(blob), download: ime }); document.body.append(a); a.click(); a.remove();
});
$('#pdf').addEventListener('click', () => window.print());

const ucitajSliku = src => new Promise(res => { const i = new Image(); i.onload = () => res(i); i.onerror = () => res(null); i.src = src; });

async function nacrtajKarticu() {
  const oznaka = aktivniBazen, g = rezultat.rekordi[oznaka];
  const W = 1080, H = 1350, S = 1;
  const c = document.createElement('canvas'); c.width = W * S; c.height = H * S;
  const x = c.getContext('2d'); x.scale(S, S);
  await document.fonts?.ready;
  const F = 'Inter, system-ui, sans-serif', M = '"JetBrains Mono", ui-monospace, monospace';
  const bg = x.createLinearGradient(0, 0, W, H); bg.addColorStop(0, '#0B1A2C'); bg.addColorStop(1, '#07111E');
  x.fillStyle = bg; x.fillRect(0, 0, W, H);
  x.strokeStyle = '#0F2137'; x.lineWidth = 2;
  for (const y of [200, 400]) { x.beginPath(); x.moveTo(0, y); x.lineTo(W, y); x.stroke(); }
  const logo = await ucitajSliku('assets/lapform-ikona.svg');
  if (logo) x.drawImage(logo, 72, 70, 76, 76);
  x.fillStyle = '#F8FAFC'; x.font = `800 46px ${F}`; x.fillText('LAP', 168, 124);
  const w = x.measureText('LAP').width; x.fillStyle = '#00E5FF'; x.fillText('FORM', 168 + w, 124);
  x.fillStyle = '#64748B'; x.font = `500 18px ${M}`; x.fillText('SWIM PERFORMANCE, DECODED.', 170, 152);
  x.fillStyle = '#00E5FF'; x.font = `600 22px ${M}`; x.fillText(L('LIČNI REKORDI', 'PERSONAL BESTS').split('').join(String.fromCharCode(8202)), 72, 250);
  x.fillStyle = '#F8FAFC'; x.font = `800 64px ${F}`; x.fillText(L(`Bazen ${bazenTxt(oznaka)}`, `${bazenTxt(oznaka)} pool`), 72, 320);
  x.fillStyle = '#94A3B8'; x.font = `400 24px ${F}`; x.fillText(`${plivanjaTxt(g.brojPlivanja)} · ${datum(Date.now())}`, 72, 362);
  // Matrica: redovi = distance, kolone = 5 stilova (bojom označeni)
  const dist = DISTANCE.filter(d => STILOVI.some(s => g.rekordi[s]?.[d]?.cist));
  const KRATKO = { slobodno: L('SLOB', 'FREE'), ledno: L('LEĐNO', 'BACK'), prsno: L('PRSNO', 'BREAST'), delfin: L('DELFIN', 'FLY'), mesovito: L('MEŠ', 'IM') };
  const x0 = 72, kol1 = 150, sir = (W - x0 * 2 - kol1) / STILOVI.length;
  const red = Math.min(118, (H - 120 - 506) / Math.max(dist.length, 1)), gust = red < 100;
  const [oT, oP, oD] = gust ? [-6, 15, 31] : [2, 26, 44];
  let y = 430;
  x.fillStyle = '#132740'; roundRect(x, x0, y, W - x0 * 2, 76, 16); x.fill();
  STILOVI.forEach((s, i) => {
    const cx = x0 + kol1 + sir * (i + .5);
    x.fillStyle = BOJA[s]; roundRect(x, cx - 22, y + 16, 44, 5, 2.5); x.fill();
    x.textAlign = 'center'; x.fillStyle = '#E2E8F0'; x.font = `700 20px ${M}`; x.fillText(KRATKO[s], cx, y + 54);
  });
  x.textAlign = 'left'; x.fillStyle = '#64748B'; x.font = `700 16px ${M}`; x.fillText(L('DISTANCA', 'DISTANCE'), x0 + 22, y + 48);
  y += 76;
  for (const d of dist) {
    x.fillStyle = '#CBD5E1'; x.font = `700 26px ${M}`; x.fillText(`${d} m`, x0 + 22, y + red / 2 + 9);
    STILOVI.forEach((s, i) => {
      const r = g.rekordi[s]?.[d]; const cx = x0 + kol1 + sir * (i + .5);
      x.textAlign = 'center';
      if (r?.cist) {
        const t = formatVreme(r.cist.vreme);
        x.fillStyle = '#F8FAFC'; x.font = `700 ${t.length > 7 || gust ? 24 : 28}px ${M}`; x.fillText(t, cx, y + red / 2 + oT);
        x.fillStyle = '#00E5FF'; x.font = `500 15px ${M}`; x.fillText(`${tempo(r.cist.vreme, g, d)}/100`, cx, y + red / 2 + oP);
        x.fillStyle = '#64748B'; x.font = `400 13px ${M}`; x.fillText(new Date(r.cist.start).toLocaleDateString(lokal(), { month: 'short', year: '2-digit' }), cx, y + red / 2 + oD);
      } else { x.fillStyle = '#334155'; x.font = `400 26px ${M}`; x.fillText('—', cx, y + red / 2 + 9); }
      x.textAlign = 'left';
    });
    y += red;
    x.strokeStyle = '#172D47'; x.beginPath(); x.moveTo(x0, y); x.lineTo(W - x0, y); x.stroke();
  }
  x.fillStyle = '#10B981'; x.beginPath(); x.arc(84, H - 72, 7, 0, 7); x.fill();
  x.fillStyle = '#64748B'; x.font = `500 18px ${M}`; x.fillText(L('100% LOKALNO · GARMIN FIT', '100% LOCAL · GARMIN FIT'), 104, H - 66);
  x.textAlign = 'right'; x.fillStyle = '#94A3B8'; x.fillText((location.host + location.pathname).replace(/\/$/, '').replace(/^.*?:\/\//, '') || 'LAPFORM', W - 72, H - 66);
  x.textAlign = 'left';
  return c;
}
function roundRect(x, a, b, w, h, r) { x.beginPath(); x.moveTo(a + r, b); x.arcTo(a + w, b, a + w, b + h, r); x.arcTo(a + w, b + h, a, b + h, r); x.arcTo(a, b + h, a, b, r); x.arcTo(a, b, a + w, b, r); x.closePath(); }

// ---------- Režim Chrome ekstenzije: podaci stižu iz Garmin Connect-a preko ekstenzije ----------
if (globalThis.chrome?.storage?.local) {
  document.body.classList.add('ekstenzija');
  chrome.storage.local.set({ [KLJUC_JEZIK]: jezik }).catch(() => {});
  const status = (t, greska) => { const e = $('#ext-status'); e.hidden = !t; e.textContent = t || ''; e.classList.toggle('greska', !!greska); };
  const PRIJAVA = () => L('Nisi prijavljen na Garmin Connect. Otvorio sam ti stranicu za prijavu: prijavi se tamo, pa se vrati ovde i klikni dugme ponovo.',
    'You are not signed in to Garmin Connect. A sign-in page has been opened: sign in there, then come back and click the button again.');
  const ucitajSacuvano = () => chrome.storage.local.get('poslednji-rezultat').then(o => {
    const r = o['poslednji-rezultat'];
    if (!r) return;
    $('#ext-vreme').textContent = L('Poslednje učitavanje: ', 'Last sync: ') + new Date(r.vreme).toLocaleString(lokal());
    plivanja = []; ocistiTrcanja();
    primi({ ...r, plivanja: r.plivanja.map(p => ({ ...p, start: p.start ? new Date(p.start) : null })) });
  });
  $('#ucitaj-garmin').addEventListener('click', async () => {
    const dugme = $('#ucitaj-garmin');
    dugme.disabled = true;
    status(L('Povezujem se sa Garmin Connect-om…', 'Connecting to Garmin Connect…'));
    try {
      const r = await chrome.runtime.sendMessage({ tip: 'ucitaj-iz-garmina' });
      if (!r?.ok) { status(r?.greska === 'PRIJAVA' ? PRIJAVA() : L('Greška: ', 'Error: ') + (r?.greska || '?'), true); dugme.disabled = false; }
    } catch (e) { status(L('Greška: ', 'Error: ') + e.message, true); dugme.disabled = false; }
  });
  chrome.runtime.onMessage.addListener(m => {
    if (m?.tip === 'napredak') status(m.tekst + (m.x != null ? ` (${Math.round(m.x * 100)}%)` : ''));
    if (m?.tip === 'greska') { status(m.tekst, true); $('#ucitaj-garmin').disabled = false; }
    if (m?.tip === 'gotovo') { status(''); $('#ucitaj-garmin').disabled = false; ucitajSacuvano(); }
  });
  ucitajSacuvano();
}

// ---------- Moduli: plivanje / vaga (kasnije trčanje, bicikl) ----------
const MODULI = ['plivanje', 'trcanje', 'vaga'];
function postaviModul(m) {
  m = MODULI.includes(m) ? m : 'plivanje';
  for (const x of MODULI) document.body.classList.toggle('modul-' + x, m === x);
  document.querySelectorAll('[data-modul]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.modul === m)));
  const hash = m === 'plivanje' ? '' : '#' + m;
  if (location.hash !== hash) history.replaceState(null, '', hash || location.pathname + location.search);
}
document.querySelectorAll('[data-modul]').forEach(b => b.addEventListener('click', () => { postaviModul(b.dataset.modul); window.scrollTo({ top: 0 }); }));
window.addEventListener('hashchange', () => postaviModul(location.hash.slice(1)));
pokreniVagu();
pokreniTrcanje();
postaviModul(location.hash.slice(1));

postaviJezik(jezik);
