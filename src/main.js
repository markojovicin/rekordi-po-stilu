import { izracunajRekorde, oznaciSumnjive, medijaneBazena, formatVreme, oznakaBazena, jeUobicajenBazen,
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
  if (p.bazenConnect) return { bazen: p.bazenConnect, jedinica: p.jedinicaConnect || p.jedinica, izvor: 'Connect' };
  return { bazen: p.bazenFit, jedinica: p.jedinica, izvor: 'sat' };
}

function preracunaj() {
  const ulazi = plivanja.map(p => ({ ...p, ...bazenZa(p) }));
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
      el('thead', {}, el('tr', {}, el('th', { scope: 'col' }, 'Stil'), dist.map(d => el('th', { scope: 'col' }, `${d} m`)))),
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
      el('div', { class: 'skrol' }, tabela)));
  }
  crtajPlivanja();
}

function crtajPlivanja() {
  const lista = $('#lista-plivanja'); lista.replaceChildren();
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
        el('div', { class: 'opis' }, el('b', {}, datum(p.start)), ' ', p.naziv || '', el('br'),
          el('small', {}, `${akt} dužina • bazen ${oznakaBazena(p.bazen, p.jedinica)} (${p.izvor === 'ručno' ? 'ispravljeno ručno' : p.izvor === 'Connect' ? 'iz Garmin Connect-a' : 'sa sata'})`)),
        el('div', { class: 'ispravka' }, inp, jed, el('button', { onclick: sacuvaj }, 'Ispravi'), vrati));
    };
    lista.append(stavka());
    if (cudan) cudniUl.append(stavka());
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
        d.sumnjiva ? el('span', { class: 'r' }, '⚠️ ' + d.razlog) : null))));
  };
  sadrzaj.append(blok('Rekord (bez sumnjivih dužina)', r.cist, false));
  if (r.garmin && (!r.cist || r.garmin.vreme < r.cist.vreme - 0.004)) sadrzaj.append(blok('Po Garminu (sa sumnjivim dužinama)', r.garmin, true));
  dlg.showModal();
}
$('#zatvori').addEventListener('click', () => $('#detalji').close());
$('#detalji').addEventListener('click', e => { if (e.target.id === 'detalji') e.target.close(); });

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
