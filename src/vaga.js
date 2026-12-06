// LAPFORM · Vaga: ručni unos merenja sa vage → FIT fajl za Garmin Connect (Import Data). Sve ostaje u browseru.
// ---- FIT weight-scale encoder (pure, no DOM) ----
const FIT_EPOCH = 631065600; // 1989-12-31T00:00:00Z
const CRC_T = [0x0000,0xCC01,0xD801,0x1400,0xF001,0x3C00,0x2800,0xE401,0xA001,0x6C00,0x7800,0xB401,0x5000,0x9C01,0x8801,0x4400];
function fitCrc(bytes, crc = 0) {
  for (const b of bytes) {
    let t = CRC_T[crc & 0xF]; crc = (crc >> 4) & 0x0FFF; crc = crc ^ t ^ CRC_T[b & 0xF];
    t = CRC_T[crc & 0xF]; crc = (crc >> 4) & 0x0FFF; crc = crc ^ t ^ CRC_T[(b >> 4) & 0xF];
  }
  return crc;
}
// weight_scale (global 30) fields: [defNum, size, baseType, scale]
const WS_FIELDS = {
  weight:      [0, 2, 0x84, 100],
  fat:         [1, 2, 0x84, 100],
  water:       [2, 2, 0x84, 100],
  bone:        [4, 2, 0x84, 100],
  muscle:      [5, 2, 0x84, 100],
  bmr:         [7, 2, 0x84, 4],
  physique:    [8, 1, 0x02, 1],
  visceral:    [11, 1, 0x02, 1],
  bmi:         [13, 2, 0x84, 10],
};
const FIELD_ORDER = ['weight','fat','water','bone','muscle','bmr','physique','visceral','bmi'];

function toFitTime(date) { return Math.round(date.getTime() / 1000) - FIT_EPOCH; }

// records: [{date: Date, weight, fat, water, bone, muscle, bmr, visceral, bmi, physique}] (numbers or null)
export function buildWeightFit(records, now = new Date()) {
  const body = [];
  const u8 = v => body.push(v & 0xFF);
  const u16 = v => { body.push(v & 0xFF, (v >> 8) & 0xFF); };
  const u32 = v => { body.push(v & 0xFF, (v >>> 8) & 0xFF, (v >>> 16) & 0xFF, (v >>> 24) & 0xFF); };

  // file_id definition (local 0, global 0)
  body.push(0x40, 0, 0); u16(0); body.push(5);
  body.push(0,1,0x00, 1,2,0x84, 2,2,0x84, 3,4,0x8C, 4,4,0x86);
  // file_id data
  body.push(0x00); u8(9); u16(255); u16(0);
  u32((Math.floor(Math.random() * 0x7FFFFFFE) + 1) >>> 0); u32(toFitTime(now));

  const sorted = [...records].sort((a, b) => a.date - b.date);
  for (const r of sorted) {
    const present = FIELD_ORDER.filter(k => r[k] != null && !Number.isNaN(r[k]));
    // definition: local 0, global 30
    body.push(0x40, 0, 0); u16(30); body.push(1 + present.length);
    body.push(253, 4, 0x86);
    for (const k of present) { const [n, s, bt] = WS_FIELDS[k]; body.push(n, s, bt); }
    // data
    body.push(0x00); u32(toFitTime(r.date));
    for (const k of present) {
      const [, s, , scale] = WS_FIELDS[k];
      const raw = Math.round(r[k] * scale);
      if (s === 1) u8(raw); else u16(raw);
    }
  }

  const header = [14, 0x20, 0, 0, 0, 0, 0, 0, 0x2E, 0x46, 0x49, 0x54, 0, 0]; // proto 2.0
  const prof = 2132; header[2] = prof & 0xFF; header[3] = prof >> 8;
  const n = body.length;
  header[4] = n & 0xFF; header[5] = (n >> 8) & 0xFF; header[6] = (n >> 16) & 0xFF; header[7] = (n >> 24) & 0xFF;
  const hc = fitCrc(header.slice(0, 12)); header[12] = hc & 0xFF; header[13] = hc >> 8;
  const all = new Uint8Array(14 + n + 2);
  all.set(header, 0); all.set(body, 14);
  const fc = fitCrc(all.subarray(0, 14 + n));
  all[14 + n] = fc & 0xFF; all[15 + n] = fc >> 8;
  return all;
}

// ---------- UI ----------
const RASPON = { weight: [25, 250], fat: [2, 70], water: [20, 80], bone: [0.5, 10], muscle: [5, 120], musTotal: [10, 150], visceral: [1, 59], bmr: [500, 5000], bmi: [8, 80] };
const POLJA = [
  ['weight', 'Težina (kg)', 'Weight (kg)', '70.6'],
  ['fat', 'Masnoća (%)', 'Body Fat (%)', '17.9'],
  ['water', 'Voda u telu (%)', 'Body Water (%)', '56.6'],
  ['bone', 'Koštana masa (kg)', 'Bone Mineral Content (kg)', '3.0'],
  ['musTotal', 'Mišićna masa (kg)', 'Muscle Mass (kg)', '54.9'],
  ['muscle', 'Skeletni mišići (kg, ako piše)', 'Skeletal Muscle (kg, if shown)', 'auto'],
  ['visceral', 'Visceralna mast (1–59)', 'Visceral Fat (1–59)', '7.5'],
  ['bmr', 'Bazalni metabolizam (kcal)', 'BMR (kcal/day)', '1596'],
  ['bmi', 'BMI', 'BMI', 'auto'],
];
const KLJUC = 'lapform:vaga';
const $ = s => document.querySelector(s);
const sr = () => document.documentElement.dataset.jezik === 'sr';
const L = (a, b) => (sr() ? a : b);
const pad = n => String(n).padStart(2, '0');
const broj = v => { if (v == null) return null; v = String(v).trim().replace(',', '.'); if (!v) return null; const x = Number(v); return Number.isFinite(x) ? x : NaN; };
const fmt = (v, d) => v == null ? '–' : (+v).toFixed(d).replace('.', sr() ? ',' : '.');

let lista, poruka;

function noviUnos(vr) {
  const sad = new Date();
  const v = vr || { d: `${sad.getFullYear()}-${pad(sad.getMonth() + 1)}-${pad(sad.getDate())}`, t: `${pad(sad.getHours())}:${pad(sad.getMinutes())}` };
  const s = document.createElement('section'); s.className = 'merenje';
  s.innerHTML = `<div class="m-glava"><h3></h3><button type="button" class="tekst ukloni"></button></div><div class="m-polja"></div><p class="m-por"></p>`;
  const polja = s.querySelector('.m-polja');
  const dodaj = (k, tip, attrs = {}) => {
    const lab = document.createElement('label'); const sp = document.createElement('span'); sp.dataset.naziv = k; lab.append(sp);
    const inp = document.createElement('input'); inp.type = tip; inp.dataset.k = k; Object.assign(inp, attrs);
    if (v[k] != null) inp.value = v[k];
    inp.addEventListener('input', osvezi); lab.append(inp); polja.append(lab);
  };
  dodaj('d', 'date'); dodaj('t', 'time');
  for (const [k, , , ph] of POLJA) dodaj(k, 'text', { inputMode: k === 'bmr' ? 'numeric' : 'decimal', placeholder: ph });
  s.querySelector('.ukloni').addEventListener('click', () => { s.remove(); osvezi(); });
  lista.append(s);
  return s;
}

function procitaj(s) {
  const g = k => s.querySelector(`[data-k="${k}"]`);
  const o = { greske: [], napomene: [] };
  const d = g('d').value, t = g('t').value || '07:00';
  if (!d) o.greske.push(L('Upiši datum.', 'Enter a date.'));
  o.date = d ? new Date(`${d}T${t}`) : null;
  for (const [k, nsr, nen] of POLJA) {
    const inp = g(k), x = broj(inp.value); inp.classList.remove('lose');
    if (x == null) { o[k] = null; continue; }
    const [lo, hi] = RASPON[k];
    if (Number.isNaN(x) || x < lo || x > hi) { inp.classList.add('lose'); o.greske.push(L(`${nsr}: broj od ${lo} do ${hi}.`, `${nen}: expected a number from ${lo} to ${hi}.`)); o[k] = null; continue; }
    o[k] = x;
  }
  if (o.weight == null && !g('weight').classList.contains('lose')) o.greske.push(L('Težina je obavezna.', 'Weight is required.'));
  if (o.muscle == null && o.musTotal != null) {
    o.muscle = Math.round(o.musTotal * 0.574 * 10) / 10; g('muscle').placeholder = fmt(o.muscle, 1);
    o.napomene.push(L(`Skeletni mišići za Garmin procenjeni iz mišićne mase: ${fmt(o.muscle, 1)} kg.`, `Skeletal muscle for Garmin estimated from muscle mass: ${fmt(o.muscle, 1)} kg.`));
  } else if (!g('muscle').value.trim()) g('muscle').placeholder = 'auto';
  const h = broj($('#v-visina').value);
  if (o.bmi == null && o.weight != null && h > 100 && h < 230) {
    o.bmi = Math.round(o.weight / ((h / 100) ** 2) * 10) / 10; g('bmi').placeholder = fmt(o.bmi, 1);
    o.napomene.push(L(`BMI izračunat: ${fmt(o.bmi, 1)}.`, `BMI calculated: ${fmt(o.bmi, 1)}.`));
  } else if (o.bmi == null) g('bmi').placeholder = 'auto';
  if (o.visceral != null) { const r = Math.round(o.visceral); if (r !== o.visceral) o.napomene.push(L(`Visceralna mast ${fmt(o.visceral, 1)} se čuva kao ${r}: Garmin prima samo cele brojeve.`, `Visceral fat ${o.visceral} is saved as ${r}: Garmin stores whole numbers only.`)); o.visceral = r; }
  return o;
}

function skupi() {
  const sve = [...lista.querySelectorAll('.merenje')]; const rec = []; let lose = 0, dupl = false; const vid = new Set();
  sve.forEach((s, i) => {
    s.querySelector('h3').textContent = sve.length > 1 ? L(`Merenje ${i + 1} od ${sve.length}`, `Weigh-in ${i + 1} of ${sve.length}`) : L('Merenje', 'Weigh-in');
    s.querySelector('.ukloni').textContent = L('Ukloni', 'Remove'); s.querySelector('.ukloni').hidden = sve.length < 2;
    s.querySelectorAll('[data-naziv]').forEach(sp => { const k = sp.dataset.naziv; const p = POLJA.find(x => x[0] === k); sp.textContent = k === 'd' ? L('Datum', 'Date') : k === 't' ? L('Vreme', 'Time') : L(p[1], p[2]); });
    const r = procitaj(s), m = s.querySelector('.m-por');
    m.textContent = r.greske.length ? r.greske.join(' ') : r.napomene.join(' '); m.classList.toggle('upoz', r.greske.length > 0);
    if (r.greske.length) { lose++; return; }
    const k = r.date.getTime(); if (vid.has(k)) dupl = true; vid.add(k); rec.push(r);
  });
  return { rec, lose, dupl };
}

function sacuvaj() {
  try { localStorage.setItem(KLJUC, JSON.stringify({ redovi: [...lista.querySelectorAll('.merenje')].map(s => Object.fromEntries([...s.querySelectorAll('input')].map(i => [i.dataset.k, i.value]))), visina: $('#v-visina').value })); } catch { /* */ }
}

function status(t, kl) { poruka.textContent = t; poruka.className = 'v-status' + (kl ? ' ' + kl : ''); }

function osvezi() {
  const { rec, lose, dupl } = skupi();
  $('#v-preuzmi').disabled = lose > 0 || !rec.length || dupl;
  if (dupl) status(L('Dva merenja imaju isti datum i vreme. Promeni jedno.', 'Two weigh-ins have the same date and time. Change one of them.'), 'greska');
  else if (lose) status(lose === 1 ? L('Jedno merenje treba ispraviti.', 'One weigh-in needs fixing.') : L(`${lose} merenja treba ispraviti.`, `${lose} weigh-ins need fixing.`), 'greska');
  else status(L(`Spremno: ${rec.length} ${rec.length === 1 ? 'merenje' : 'merenja'}.`, `Ready: ${rec.length} weigh-in${rec.length === 1 ? '' : 's'}.`));
  const r = rec[rec.length - 1] || null;
  const st = [[L('Težina', 'Weight'), r && fmt(r.weight, 1), 'kg'], ['BMI', r && fmt(r.bmi, 1), ''], [L('Masnoća', 'Body fat'), r && fmt(r.fat, 1), '%'],
    [L('Skeletni mišići', 'Skeletal muscle'), r && fmt(r.muscle, 1), 'kg'], [L('Kosti', 'Bone mineral'), r && fmt(r.bone, 1), 'kg'], [L('Voda', 'Body water'), r && fmt(r.water, 1), '%']];
  $('#v-statistika').replaceChildren(...st.map(([n, v, u]) => { const d = document.createElement('div'); d.className = 'v-stat'; const b = document.createElement('b'); b.textContent = v && v !== '–' ? `${v}${u ? ' ' + u : ''}` : '–'; const s = document.createElement('span'); s.textContent = n; d.append(b, s); return d; }));
  sacuvaj();
}

function preuzmi() {
  const { rec, lose, dupl } = skupi(); if (lose || dupl || !rec.length) return;
  const fit = buildWeightFit(rec);
  const prvi = rec.map(r => r.date).sort((a, b) => a - b)[0];
  const ime = `weight-${prvi.getFullYear()}-${pad(prvi.getMonth() + 1)}-${pad(prvi.getDate())}${rec.length > 1 ? `-${rec.length}-weigh-ins` : ''}.fit`;
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([fit], { type: 'application/octet-stream' })); a.download = ime;
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  status(L(`Preuzeto: ${ime}. Sad ga uvezi u Garmin Connect (Import Data).`, `Downloaded ${ime}. Now import it in Garmin Connect (Import Data).`), 'ok');
}

export function pokreniVagu() {
  lista = $('#v-lista'); poruka = $('#v-status');
  if (!lista) return;
  let d = null; try { d = JSON.parse(localStorage.getItem(KLJUC) || 'null'); } catch { /* */ }
  if (d?.visina) $('#v-visina').value = d.visina;
  if (Array.isArray(d?.redovi) && d.redovi.length) d.redovi.forEach(r => noviUnos(r)); else noviUnos();
  $('#v-dodaj').addEventListener('click', () => { noviUnos().querySelector('[data-k="weight"]').focus(); osvezi(); });
  $('#v-preuzmi').addEventListener('click', preuzmi);
  $('#v-visina').addEventListener('input', osvezi);
  new MutationObserver(osvezi).observe(document.documentElement, { attributes: true, attributeFilter: ['data-jezik'] });
  osvezi();
}
