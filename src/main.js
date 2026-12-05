import { blizuStandarda, izracunajRekorde, oznaciSumnjive, medijaneBazena, formatVreme, oznakaBazena, jeUobicajenBazen,
  STILOVI, NAZIV_STILA, DISTANCE, YARD } from './core.js';

const $ = s => document.querySelector(s);
const el = (tag, attrs = {}, ...deca) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') e.className = v; else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (v !== false && v != null) e.setAttribute(k, v);
  }
  for (const d of deca.flat()) if (d != null) e.append(d.nodeType ? d : document.createTextNode(d));
  return e;
};
const datum = d => d ? new Date(d).toLocaleDateString('sr-Latn-RS', { day: 'numeric', month: 'numeric', year: 'numeric' }) : '?';
const plivanjaTxt = n => { const d = n % 10, s = n % 100; return `${n} ` + (d === 1 && s !== 11 ? 'plivanje' : d >= 2 && d <= 4 && (s < 12 || s > 14) ? 'plivanja' : 'plivanja'); };
const KLJUC_ISPRAVKI = 'rekordi-po-stilu:ispravke-bazena';

let plivanja = [];   // { kljuc, id, ime, naziv, start, bazenFit, bazenConnect, jedinica, duzine }
let ispravke = {};
try { ispravke = JSON.parse(localStorage.getItem(KLJUC_ISPRAVKI) || '{}'); } catch { ispravke = {}; }
let rezultat = null;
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

// ---------- Učitavanje ----------
const zona = $('#zona'), ulaz = $('#ulaz');
zona.addEventListener('click', () => ulaz.click());
zona.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); ulaz.click(); } });
ulaz.addEventListener('change', () => { if (ulaz.files.length) pokreni([...ulaz.files]); ulaz.value = ''; });
['dragenter', 'dragover'].forEach(t => document.addEventListener(t, e => { e.preventDefault(); zona.classList.add('preko'); }));
['dragleave', 'drop'].forEach(t => document.addEventListener(t, e => { e.preventDefault(); if (t === 'drop' || e.target === document.documentElement) zona.classList.remove('preko'); }));
document.addEventListener('drop', e => { const f = [...(e.dataTransfer?.files || [])]; if (f.length) pokreni(f); });

let worker;
function pokreni(fajlovi) {
  worker?.terminate();
  worker = new Worker('worker.js');
  $('#napredak').hidden = false; $('#rezultati').hidden = true; $('#greska').hidden = true;
  $('#napredak-tekst').textContent = 'Otvaram fajl…';
  worker.onmessage = ({ data }) => {
    if (data.tip === 'napredak') {
      $('#napredak-tekst').textContent = `Pregledano ${data.pregledano} aktivnosti, pronađeno ${data.plivanja} plivanja u bazenu…`;
      $('#napredak-fajl').textContent = data.trenutno || '';
    } else if (data.tip === 'gotovo') {
      $('#napredak').hidden = true;
      primi(data);
    }
  };
  worker.onerror = e => { $('#napredak').hidden = true; prikaziGresku('Došlo je do greške pri čitanju: ' + (e.message || 'nepoznato') + '. Probaj ponovo ili sa drugim fajlom.'); };
  worker.postMessage({ fajlovi });
}

function prikaziGresku(t) { const g = $('#greska'); g.textContent = t; g.hidden = false; }

function primi({ plivanja: nova, connect, greske, pregledano }) {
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
  if (!plivanja.length) {
    prikaziGresku(pregledano
      ? `Pregledao sam ${pregledano} aktivnosti, ali nijedna nije plivanje u bazenu sa zabeleženim dužinama.`
      : 'U ovom fajlu nisam našao nijednu Garmin aktivnost (FIT). Proveri da li je to pravi Garmin izvoz.');
    return;
  }
  $('#info').textContent = `Pregledano ${pregledano} aktivnosti • ${plivanjaTxt(plivanja.length)} u bazenu` +
    (connect.length ? ' • dužine bazena iz Garmin Connect-a' : '') + (greske.length ? ` • ${greske.length} fajlova nije moglo da se pročita` : '');
  $('#uputstvo').open = false;
  document.body.classList.add('ucitano');
  $('#zona .veliko').textContent = 'Učitaj još fajlova ili drugi izvoz';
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
  rezultat = { rekordi: izracunajRekorde(ulazi), ulazi, med: medijaneBazena(ulazi) };
  crtaj();
}

// ---------- Prikaz ----------
function crtaj() {
  $('#rezultati').hidden = false;
  const kont = $('#tabele'); kont.replaceChildren();
  const kat = Object.entries(rezultat.rekordi)
    .filter(([, g]) => Object.keys(g.rekordi).length)
    .sort((a, b) => b[1].brojPlivanja - a[1].brojPlivanja);
  if (!kat.length) kont.append(el('p', { class: 'napomena' }, 'Nema nijednog rekorda: ni u jednom plivanju nema dovoljno uzastopnih dužina istog stila za 50 m ili više.'));
  for (const [oznaka, g] of kat) {
    const dist = DISTANCE.filter(d => STILOVI.some(s => g.rekordi[s]?.[d]));
    const stilovi = STILOVI.filter(s => g.rekordi[s]);
    const tabela = el('table', { class: 'rek' },
      el('thead', {}, el('tr', {}, el('th', { scope: 'col' }, 'Stil'), dist.map(d => el('th', { scope: 'col' }, `${d} m`, g.priblizno?.[d] ? el('small', { class: 'stv' }, `stvarno ${String(g.priblizno[d]).replace('.', ',')} m`) : null)))),
      el('tbody', {}, stilovi.map(s => el('tr', {}, el('th', { scope: 'row' }, NAZIV_STILA[s]),
        dist.map(d => {
          const r = g.rekordi[s]?.[d];
          if (!r) return el('td', { class: 'prazno' }, '–');
          const glavni = r.cist || r.garmin;
          const razlika = r.garmin && (!r.cist || r.garmin.vreme < r.cist.vreme - 0.004);
          return el('td', {}, el('button', { class: 'celija', onclick: () => detalji(oznaka, s, d, r), title: 'Prikaži dužine' },
            el('span', { class: 'vreme' + (r.cist ? '' : ' samo-garmin') }, r.cist ? formatVreme(r.cist.vreme) : '–'),
            r.cist ? el('span', { class: 'dat' }, datum(r.cist.start)) : el('span', { class: 'dat' }, 'samo sumnjive'),
            razlika ? el('span', { class: 'garmin' }, 'Garmin ' + formatVreme(r.garmin.vreme)) : null));
        }))))
    );
    kont.append(el('section', { class: 'bazen' },
      el('h3', {}, `Bazen ${oznaka}`, el('span', { class: 'broj' }, ` • ${plivanjaTxt(g.brojPlivanja)}`)),
      g.priblizno ? el('p', { class: 'napomena-bazen' }, `Bazen nije standardne dužine, pa su distance približne: broji se isti broj dužina kao u bazenu od ${blizuStandarda(g.bazen, g.jedinica)} m, a ispod svake distance piše stvarna.`) : null,
      el('div', { class: 'skrol' }, tabela)));
  }
  crtajPlivanja();
}

function crtajPlivanja() {
  const lista = $('#lista-plivanja'); lista.replaceChildren();
  crtajMasovno();
  const cudna = rezultat.ulazi.filter(p => p.bazen && !jeUobicajenBazen(p.bazen, p.jedinica));
  const upoz = $('#upozorenje');
  upoz.replaceChildren();
  if (cudna.length) {
    const poDuzini = {};
    for (const p of cudna) (poDuzini[oznakaBazena(p.bazen, p.jedinica)] ||= []).push(p);
    upoz.append(el('strong', {}, '⚠️ Bazen neobične dužine: '),
      Object.entries(poDuzini).map(([k, v]) => `${k} (${v.length}×)`).join(', ') + '. ',
      'Ako je sat bio pogrešno podešen (npr. piše 21 m, a bazen je 25 m), ', el('a', { href: '#cudni' }, 'ispravi dužinu ispod tabela'), '.');
    upoz.hidden = false;
  } else upoz.hidden = true;
  const cudniUl = $('#cudni ul'); cudniUl.replaceChildren();
  $('#cudni').hidden = !cudna.length;
  const sortirana = [...rezultat.ulazi].sort((a, b) => (jeUobicajenBazen(a.bazen, a.jedinica) - jeUobicajenBazen(b.bazen, b.jedinica)) || ((b.start || 0) - (a.start || 0)));
  for (const p of sortirana) {
    const cudan = p.bazen && !jeUobicajenBazen(p.bazen, p.jedinica);
    const akt = p.duzine.filter(d => d.aktivna).length;
    const vrednost = p.jedinica === 'yd' ? +(p.bazen / YARD).toFixed(2) : +(+p.bazen).toFixed(2);
    const stavka = () => {
      const inp = el('input', { type: 'number', inputmode: 'decimal', min: '5', max: '200', step: '0.5', value: vrednost, 'aria-label': 'Dužina bazena' });
      const jed = el('select', { 'aria-label': 'Jedinica' }, el('option', { value: 'm' }, 'm'), el('option', { value: 'yd' }, 'yd'));
      jed.value = p.jedinica;
      const sacuvaj = () => {
        const v = parseFloat(String(inp.value).replace(',', '.'));
        if (!(v >= 5 && v <= 200)) { inp.classList.add('lose'); return; }
        ispravke[p.kljuc] = { vrednost: v, jedinica: jed.value };
        localStorage.setItem(KLJUC_ISPRAVKI, JSON.stringify(ispravke));
        preracunaj();
      };
      const vrati = ispravke[p.kljuc] ? el('button', { class: 'tekst', onclick: () => { delete ispravke[p.kljuc]; localStorage.setItem(KLJUC_ISPRAVKI, JSON.stringify(ispravke)); preracunaj(); } }, 'vrati') : null;
      return el('li', { class: cudan ? 'cudan' : '' },
        el('div', { class: 'opis' }, el('b', {}, datum(p.start)), ' ', p.naziv || '',
          p.ispravljeno ? el('span', { class: 'oznaka-isp' }, ' ✏️ dužine ispravljene') : null, el('br'),
        el('small', {}, `${akt} dužina • bazen ${oznakaBazena(p.bazen, p.jedinica)} (${p.izvor === 'ručno' ? 'ispravljeno ručno' : p.izvor === 'pravilo' ? 'po tvom pravilu za bazen' : p.izvor === 'Connect' ? 'iz Garmin Connect-a' : 'sa sata'})`)),
        el('div', { class: 'ispravka' }, inp, jed, el('button', { onclick: sacuvaj }, 'Ispravi'), vrati,
          el('button', { class: 'uredi', onclick: () => otvoriEditor(p.kljuc) }, '✏️ Uredi dužine')));
    };
    lista.append(stavka());
    if (cudan) cudniUl.append(stavka());
  }
}

function crtajMasovno() {
  const box = $('#masovno'); box.replaceChildren();
  const kat = {};
  for (const p of rezultat.ulazi) { const g = garminBazen(p); if (g.bazen) (kat[oznakaBazena(g.bazen, g.jedinica)] ||= { g, n: 0 }).n++; }
  const izbor = el('select', { 'aria-label': 'Bazen po Garmin-u' }, Object.entries(kat).sort((a, b) => b[1].n - a[1].n).map(([k, v]) => el('option', { value: k }, `${k} (${plivanjaTxt(v.n)})`)));
  const od = el('input', { type: 'date', 'aria-label': 'Od datuma' });
  const nova = el('input', { type: 'number', inputmode: 'decimal', min: '5', max: '200', step: '0.1', placeholder: 'npr. 20.5', 'aria-label': 'Stvarna dužina bazena' });
  const jed = el('select', { 'aria-label': 'Jedinica' }, el('option', { value: 'm' }, 'm'), el('option', { value: 'yd' }, 'yd'));
  const primeni = () => {
    const v = parseFloat(String(nova.value).replace(',', '.'));
    if (!(v >= 5 && v <= 200)) { nova.classList.add('lose'); return; }
    const { g } = kat[izbor.value];
    dodajPravilo({ iz: +(g.jedinica === 'yd' ? g.bazen / YARD : g.bazen).toFixed(2), jedinica: g.jedinica, od: od.value, u: v, uJedinica: jed.value });
    porukaIsp(`Zapamćeno: kad Garmin kaže ${izbor.value}${od.value ? ' (od ' + datum(od.value) + ')' : ''}, bazen je ${String(v).replace('.', ',')} ${jed.value}. Važi i za sva buduća plivanja.`);
    preracunaj();
  };
  box.append(el('b', {}, 'Moji bazeni – kad Garmin kaže '), izbor, ' od datuma ', od, ' → stvarno ', nova, jed, el('button', { onclick: primeni }, 'Zapamti'));
  if (pravila.length) {
    const lista = el('div', { class: 'pravila' }, el('span', {}, 'Zapamćeno: '));
    pravila.forEach((r, k) => lista.append(el('span', { class: 'pravilo' },
      `Garmin ${String(r.iz).replace('.', ',')} ${r.jedinica}${r.od ? ' od ' + datum(r.od) : ''} → ${String(r.u).replace('.', ',')} ${r.uJedinica} `,
      el('button', { class: 'tekst', title: 'Obriši pravilo', onclick: () => { pravila.splice(k, 1); sacuvajPravila(); preracunaj(); } }, '✕'))));
    box.append(lista);
  }
}

function detalji(oznaka, stil, dist, r) {
  const dlg = $('#detalji');
  const sadrzaj = $('#detalji-sadrzaj'); sadrzaj.replaceChildren();
  sadrzaj.append(el('h3', {}, `${NAZIV_STILA[stil]} ${dist} m • bazen ${oznaka}`));
  const blok = (naslov, x, garmin) => {
    if (!x) return el('div', { class: 'varijanta' }, el('h4', {}, naslov), el('p', {}, 'Nema niza bez sumnjivih dužina.'));
    const p = rezultat.ulazi.find(u => u.kljuc && x.start && +u.start === +x.start) || {};
    return el('div', { class: 'varijanta' + (garmin ? ' siva' : '') },
      el('h4', {}, naslov),
      el('p', { class: 'veliko' }, formatVreme(x.vreme)),
      el('p', {}, el('b', {}, datum(x.start)), x.start ? ' u ' + new Date(x.start).toLocaleTimeString('sr-Latn-RS', { hour: '2-digit', minute: '2-digit' }) : '', p.naziv ? ' • ' + p.naziv : ''),
      el('ol', { class: 'duzine' }, x.duzine.map(d => el('li', { class: d.sumnjiva ? 'sumnjiva' : '' },
        el('span', { class: 't' }, formatVreme(d.t)),
        stil === 'mesovito' ? el('span', { class: 's' }, NAZIV_STILA[d.stil]) : null,
        d.izmena ? el('span', { class: 's' }, '✏️') : null,
        d.sumnjiva ? el('span', { class: 'r' }, '⚠️ ' + d.razlog) : null))),
      el('button', { class: 'uredi', onclick: () => { dlg.close(); otvoriEditor(x.kljuc, x.od, x.duzine.length); } }, '✏️ Uredi dužine ovog plivanja'));
  };
  sadrzaj.append(blok('Rekord (bez sumnjivih dužina)', r.cist, false));
  if (r.garmin && (!r.cist || r.garmin.vreme < r.cist.vreme - 0.004)) sadrzaj.append(blok('Po Garminu (sa sumnjivim dužinama)', r.garmin, true));
  dlg.showModal();
}
$('#zatvori').addEventListener('click', () => $('#detalji').close());
$('#detalji').addEventListener('click', e => { if (e.target.id === 'detalji') e.target.close(); });

// ---------- Editor dužina (lažni okret / propušten okret / pogrešan stil) ----------
const STIL_OPCIJE = [['slobodno', 'Slobodno'], ['ledno', 'Leđno'], ['prsno', 'Prsno'], ['delfin', 'Delfin'], ['drill', 'Vežba / mešano'], ['nepoznat', 'Nepoznat']];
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
  ed = { kljuc, u, duzine: u.duzine.map(d => ({ aktivna: d.aktivna, stil: d.stil, t: d.t, ...(d.izmena ? { izmena: true, napomena: d.napomena } : {}), ...(d.potvrdjena ? { potvrdjena: true } : {}) })), oznacene: new Set(), istakni: od == null ? null : [od, od + n - 1] };
  crtajEditor();
  $('#editor').showModal();
  if (od != null) $('#editor .red.istaknut')?.scrollIntoView({ block: 'center' });
}

function crtajEditor() {
  const { u } = ed;
  $('#editor-naslov').textContent = `${datum(u.start)} ${u.naziv || ''} • bazen ${oznakaBazena(u.bazen, u.jedinica)}`;
  const d = oznaciSumnjive(ed.duzine, u.bazen, rezultat.med[oznakaBazena(u.bazen, u.jedinica)]);
  const akt = ed.duzine.filter(x => x.aktivna);
  $('#editor-zbir').textContent = `${akt.length} dužina = ${+(akt.length * (u.jedinica === 'yd' ? u.bazen / YARD : u.bazen)).toFixed(1)} ${u.jedinica} • ukupno plivanje ${formatVreme(akt.reduce((a, x) => a + x.t, 0))}` +
    (d.some(x => x.sumnjiva) ? ` • ⚠️ ${d.filter(x => x.sumnjiva).length} sumnjivih` : '');
  const lista = $('#editor-lista'); lista.replaceChildren();
  let br = 0;
  d.forEach((x, i) => {
    const ist = ed.istakni && i >= ed.istakni[0] && i <= ed.istakni[1];
    if (!x.aktivna) {
      lista.append(el('div', { class: 'red pauza' + (ist ? ' istaknut' : '') }, el('span', { class: 'br' }, ''), el('span', { class: 'pz' }, `pauza ${formatVreme(x.t)}`)));
      return;
    }
    br++;
    const cb = el('input', { type: 'checkbox', 'aria-label': `Označi dužinu ${br}` });
    cb.checked = ed.oznacene.has(i);
    cb.addEventListener('change', () => { cb.checked ? ed.oznacene.add(i) : ed.oznacene.delete(i); osveziDugmad(); });
    const vr = el('input', { class: 'vr', type: 'text', inputmode: 'decimal', value: formatVreme(x.t), 'aria-label': `Vreme dužine ${br}` });
    vr.addEventListener('change', () => {
      const t = citajVreme(vr.value);
      if (!(t > 0 && t < 3600)) { vr.classList.add('lose'); return; }
      ed.duzine[i].t = Math.round(t * 100) / 100; ed.duzine[i].izmena = true; ed.duzine[i].napomena = 'vreme ručno promenjeno'; crtajEditor();
    });
    const st = el('select', { 'aria-label': `Stil dužine ${br}` }, STIL_OPCIJE.map(([v, n]) => el('option', { value: v }, n)));
    st.value = STIL_OPCIJE.some(o => o[0] === x.stil) ? x.stil : 'drill';
    st.addEventListener('change', () => { ed.duzine[i].stil = st.value; ed.duzine[i].izmena = true; ed.duzine[i].napomena = 'stil ručno promenjen'; crtajEditor(); });
    const potvrdi = (x.sumnjiva || ed.duzine[i].potvrdjena) ? el('button', { class: 'potvrdi', type: 'button', title: 'Dužina je stvarna (npr. sprint), nije greška sata',
      onclick: e => { e.preventDefault(); const dd = ed.duzine[i]; if (dd.potvrdjena) delete dd.potvrdjena; else dd.potvrdjena = true; crtajEditor(); } },
      ed.duzine[i].potvrdjena ? '↩ poništi potvrdu' : '✓ stvarna dužina') : null;
    lista.append(el('label', { class: 'red' + (x.sumnjiva ? ' sumnjiva' : '') + (ist ? ' istaknut' : '') + (ed.duzine[i].izmena ? ' izmenjena' : '') + (ed.duzine[i].potvrdjena ? ' potvrdjena' : '') },
      cb, el('span', { class: 'br' }, br + '.'), vr, st, potvrdi,
      el('span', { class: 'nap' }, [x.sumnjiva ? '⚠️ ' + x.razlog : '', ed.duzine[i].potvrdjena ? '✓ potvrđeno kao stvarna dužina' : '', ed.duzine[i].izmena ? '✏️ ' + (ed.duzine[i].napomena || 'izmenjeno') : ''].filter(Boolean).join(' • '))));
  });
  osveziDugmad();
}

function osveziDugmad() {
  const sel = [...ed.oznacene].sort((a, b) => a - b);
  const uzastopne = sel.length >= 2 && sel.every((v, k) => k === 0 || v === sel[k - 1] + 1) && sel.every(i => ed.duzine[i].aktivna);
  $('#ed-spoji').disabled = !uzastopne;
  $('#ed-podeli').disabled = !(sel.length === 1 && ed.duzine[sel[0]].aktivna);
  $('#ed-pomoc').textContent = sel.length === 0 ? 'Označi dužine kvadratićem. Vreme i stil možeš i direktno da menjaš.'
    : uzastopne ? `Spoji ${sel.length} dužine u jednu (lažni okret).` : sel.length === 1 ? 'Podeli ovu dužinu na dve (propušten okret).' : 'Za spajanje označi uzastopne dužine (bez pauze između).';
}

$('#ed-spoji').addEventListener('click', () => {
  const sel = [...ed.oznacene].sort((a, b) => a - b);
  const t = Math.round(sel.reduce((a, i) => a + ed.duzine[i].t, 0) * 100) / 100;
  ed.duzine.splice(sel[0], sel.length, { aktivna: true, stil: ed.duzine[sel[0]].stil, t, izmena: true, napomena: 'spojeno ' + sel.map(i => formatVreme(ed.duzine[i].t)).join(' + ') });
  ed.oznacene.clear(); ed.istakni = null; crtajEditor();
});
$('#ed-podeli').addEventListener('click', () => {
  const i = [...ed.oznacene][0], x = ed.duzine[i];
  const a = Math.round(x.t * 50) / 100, b = Math.round((x.t - a) * 100) / 100;
  const nap = 'podeljeno iz ' + formatVreme(x.t);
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
  preracunaj();
});

// ---------- Uvoz / izvoz ispravki dužina (JSON) ----------
const porukaIsp = t => { const e = $('#isp-poruka'); e.textContent = t; e.hidden = !t; };
$('#izvezi-isp').addEventListener('click', () => {
  const n = new Set([...Object.keys(ispravkeDuzina), ...Object.keys(ispravke)]).size;
  if (!n && !pravila.length) { porukaIsp('Još nemaš nijednu ispravku za izvoz.'); return; }
  const blob = new Blob([JSON.stringify({ format: 'rekordi-po-stilu-ispravke', verzija: 1, napravljeno: new Date().toISOString(), ispravke: ispravkeDuzina, bazeni: ispravke, pravila })], { type: 'application/json' });
  const a = el('a', { href: URL.createObjectURL(blob), download: 'ispravke-plivanja.json' }); document.body.append(a); a.click(); a.remove();
  porukaIsp(`Sačuvano: ispravke za ${n} plivanja.`);
});
$('#uvezi-isp').addEventListener('click', () => $('#ulaz-isp').click());
$('#ulaz-isp').addEventListener('change', async () => {
  const f = $('#ulaz-isp').files[0]; $('#ulaz-isp').value = '';
  if (!f) return;
  try {
    const j = JSON.parse(await f.text());
    if (j.format !== 'rekordi-po-stilu-ispravke' || typeof j !== 'object' || (!j.ispravke && !j.bazeni && !j.pravila)) throw new Error('nije fajl sa ispravkama');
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
    porukaIsp(`Uvezene ispravke dužina za ${n} plivanja` + (nb ? ` i dužina bazena za ${nb}` : '') + (np ? `, pravila za bazene: ${np}` : '') + (plivanja.length ? ` (${nadjeno} od njih je u učitanim podacima). Rekordi su preračunati; ispravljena plivanja imaju ✏️ u listi „Sva plivanja”.` : '. Primeniće se kad učitaš svoja plivanja.'));
    if (plivanja.length) preracunaj();
  } catch (e) { porukaIsp('Ovaj fajl ne mogu da uvezem: ' + e.message + '.'); }
});

// ---------- Slika i PDF ----------
$('#slika').addEventListener('click', async () => {
  const c = nacrtajSliku();
  const blob = await new Promise(r => c.toBlob(r, 'image/png'));
  const ime = 'rekordi-po-stilu.png';
  const fajl = new File([blob], ime, { type: 'image/png' });
  if (navigator.canShare?.({ files: [fajl] }) && matchMedia('(pointer:coarse)').matches) {
    try { await navigator.share({ files: [fajl], title: 'Moji plivački rekordi' }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  const a = el('a', { href: URL.createObjectURL(blob), download: ime }); document.body.append(a); a.click(); a.remove();
});
$('#pdf').addEventListener('click', () => window.print());

function nacrtajSliku() {
  const kat = Object.entries(rezultat.rekordi).filter(([, g]) => Object.keys(g.rekordi).length).sort((a, b) => b[1].brojPlivanja - a[1].brojPlivanja);
  const S = 2, W = 1000, pad = 40, red = 64, kol1 = 170;
  const visine = kat.map(([, g]) => 70 + red * (1 + STILOVI.filter(s => g.rekordi[s]).length) + 30);
  const H = 130 + visine.reduce((a, b) => a + b, 0) + 50;
  const c = document.createElement('canvas'); c.width = W * S; c.height = H * S;
  const x = c.getContext('2d'); x.scale(S, S);
  const F = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
  x.fillStyle = '#fff'; x.fillRect(0, 0, W, H);
  x.fillStyle = '#1565d8'; x.fillRect(0, 0, W, 8);
  x.fillStyle = '#111'; x.font = `700 40px ${F}`; x.fillText('Plivački rekordi po stilu', pad, 70);
  x.fillStyle = '#666'; x.font = `400 20px ${F}`; x.fillText('Najbrži niz uzastopnih dužina iz Garmin podataka (bez sumnjivih dužina)', pad, 104);
  let y = 130;
  for (const [oznaka, g] of kat) {
    const dist = DISTANCE.filter(d => STILOVI.some(s => g.rekordi[s]?.[d]));
    const stilovi = STILOVI.filter(s => g.rekordi[s]);
    const sir = (W - pad * 2 - kol1) / Math.max(dist.length, 1);
    x.fillStyle = '#111'; x.font = `600 28px ${F}`; x.fillText(`Bazen ${oznaka}`, pad, y + 44);
    y += 70;
    x.fillStyle = '#f2f2f2'; x.fillRect(pad, y, W - pad * 2, red);
    x.fillStyle = '#444'; x.font = `600 22px ${F}`;
    dist.forEach((d, i) => { x.textAlign = 'center'; x.fillText(`${d} m`, pad + kol1 + sir * (i + .5), y + 40); });
    x.textAlign = 'left'; y += red;
    for (const s of stilovi) {
      x.strokeStyle = '#e3e3e3'; x.beginPath(); x.moveTo(pad, y + red); x.lineTo(W - pad, y + red); x.stroke();
      x.fillStyle = '#111'; x.font = `600 24px ${F}`; x.fillText(NAZIV_STILA[s], pad + 10, y + 40);
      dist.forEach((d, i) => {
        const r = g.rekordi[s]?.[d]; const cx = pad + kol1 + sir * (i + .5);
        x.textAlign = 'center';
        if (r?.cist) {
          x.fillStyle = '#111'; x.font = `700 24px ${F}`; x.fillText(formatVreme(r.cist.vreme), cx, y + 34);
          x.fillStyle = '#888'; x.font = `400 15px ${F}`; x.fillText(datum(r.cist.start), cx, y + 54);
        } else { x.fillStyle = '#bbb'; x.font = `400 24px ${F}`; x.fillText('–', cx, y + 40); }
        x.textAlign = 'left';
      });
      y += red;
    }
    y += 30;
  }
  x.fillStyle = '#999'; x.font = `400 16px ${F}`; x.fillText('Napravljeno aplikacijom „Rekordi po stilu" • ' + location.host + location.pathname, pad, H - 24);
  return c;
}

// ---------- Režim Chrome ekstenzije: podaci stižu iz Garmin Connect-a preko ekstenzije ----------
if (globalThis.chrome?.storage?.local) {
  document.body.classList.add('ekstenzija');
  const status = (t, greska) => { const e = $('#ext-status'); e.hidden = !t; e.textContent = t || ''; e.classList.toggle('greska', !!greska); };
  const PRIJAVA = 'Nisi prijavljen na Garmin Connect. Otvorio sam ti stranicu za prijavu: prijavi se tamo, pa se vrati ovde i klikni dugme ponovo.';
  const ucitajSacuvano = () => chrome.storage.local.get('poslednji-rezultat').then(o => {
    const r = o['poslednji-rezultat'];
    if (!r) return;
    $('#ext-vreme').textContent = 'Poslednje učitavanje iz Garmin-a: ' + new Date(r.vreme).toLocaleString('sr-Latn-RS');
    plivanja = [];
    primi({ ...r, plivanja: r.plivanja.map(p => ({ ...p, start: p.start ? new Date(p.start) : null })) });
  });
  $('#ucitaj-garmin').addEventListener('click', async () => {
    const dugme = $('#ucitaj-garmin');
    dugme.disabled = true;
    status('Povezujem se sa Garmin Connect-om…');
    try {
      const r = await chrome.runtime.sendMessage({ tip: 'ucitaj-iz-garmina' });
      if (!r?.ok) { status(r?.greska === 'PRIJAVA' ? PRIJAVA : 'Greška: ' + (r?.greska || 'nepoznata'), true); dugme.disabled = false; }
    } catch (e) { status('Greška: ' + e.message, true); dugme.disabled = false; }
  });
  chrome.runtime.onMessage.addListener(m => {
    if (m?.tip === 'napredak') status(m.tekst + (m.x != null ? ` (${Math.round(m.x * 100)}%)` : ''));
    if (m?.tip === 'greska') { status(m.tekst, true); $('#ucitaj-garmin').disabled = false; }
    if (m?.tip === 'gotovo') { status(''); $('#ucitaj-garmin').disabled = false; ucitajSacuvano(); }
  });
  ucitajSacuvano();
}
