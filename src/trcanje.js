// LAPFORM · Trčanje: najbolji rezultati na standardnim distancama iz FIT zapisa (distanca + vreme),
// uz otkrivanje GPS skokova. Deli ga web (worker), ekstenzija i Node test.
import { Decoder, Stream } from '@garmin/fitsdk';

export const DISTANCE_TR = [100, 200, 400, 800, 1000, 1500, 1609.344, 3000, 5000, 10000, 15000, 16093.44, 20000, 21097.5, 25000, 30000, 42195];
// Kratke distance su procena: GPS beleži jednom u sekundi uz grešku od nekoliko metara (pouzdano samo u Track Run modu).
export const PROCENA = new Set([100, 200]);
// Verzija računanja: kad se promeni (nove distance, pravila), sačuvani sažeci se računaju ponovo.
export const ALG_TR = 3;
export const NAZIV_DIST = { 100: '100 m', 200: '200 m', 800: '800 m', 1500: '1500 m', 16093.44: '10 mi', 20000: '20 km', 25000: '25 km', 400: '400 m', 1000: '1 km', 1609.344: '1 mi', 3000: '3 km', 5000: '5 km', 10000: '10 km', 15000: '15 km', 21097.5: 'HM', 30000: '30 km', 42195: 'M' };
// Brzina iznad koje je deonica sigurno greška GPS-a (m/s): pojedinačna tačka i prosek na 10 s.
// Svetski rekord na 400 m je ~9,3 m/s prosečno, vrh sprinta ~12,4 m/s.
const MAX_TACKA = 12.5, MAX_10S = 10;
// Relativno pravilo: tačka 2,5× brža od medijane trčanja i brža od 6,5 m/s (nije ni stride ni 400 m ponavljanje).
const REL_FAKTOR = 2.5, REL_MIN = 6.5, GPS_PROTIV_SATA = 1.35, MAX_NAGIB = 0.02;
// Rupa u zapisu (sat izgubio signal) posle koje je distanca skočila previše za proteklo vreme.
const SPORTOVI = new Set(['running']);

/** Brza provera bez punog dekodiranja: sport u poruci sport (12) ili session (18) je trčanje (1)? */
export function brzoJeTrcanje(b) {
  try {
    if (b.length < 14 || b[8] !== 0x2e || b[9] !== 0x46 || b[10] !== 0x49 || b[11] !== 0x54) return false;
    const hs = b[0], dataSize = b[4] | (b[5] << 8) | (b[6] << 16) | (b[7] << 24);
    const kraj = Math.min(b.length, hs + dataSize);
    const defs = [];
    let i = hs;
    while (i < kraj) {
      const h = b[i++];
      if (h & 0x80) { const d = defs[(h >> 5) & 3]; if (!d) return false; if (d.cilj) { const r = proveri(b, i, d); if (r != null) return r; } i += d.vel; continue; }
      const lok = h & 0x0f;
      if (h & 0x40) {
        const arch = b[i + 1], gmn = arch ? (b[i + 2] << 8) | b[i + 3] : b[i + 2] | (b[i + 3] << 8);
        const nf = b[i + 4]; let p = i + 5, vel = 0; const polja = [];
        for (let k = 0; k < nf; k++) { polja.push([b[p], vel]); vel += b[p + 1]; p += 3; }
        if (h & 0x20) { const nd = b[p++]; for (let k = 0; k < nd; k++) { vel += b[p + 1]; p += 3; } }
        defs[lok] = { gmn, vel, polja, cilj: gmn === 12 || gmn === 18 };
        i = p; continue;
      }
      const d = defs[lok]; if (!d) return false;
      if (d.cilj) { const r = proveri(b, i, d); if (r != null) return r; }
      i += d.vel;
    }
    return false;
  } catch { return true; }
}
function proveri(b, i, d) {
  const polje = d.gmn === 12 ? 0 : 5; // sport
  for (const [num, off] of d.polja) if (num === polje) return b[i + off] === 1;
  return null;
}

/** Pročita FIT trčanja i izračuna sve što treba za rekorde. Vraća null ako nije trčanje sa distancom. */
export function citajTrcanje(bytes, imeFajla = '') {
  const stream = Stream.fromByteArray(bytes);
  if (!Decoder.isFIT(stream)) return null;
  const { messages } = new Decoder(stream).read({ expandComponents: true, mergeHeartRates: false, applyScaleAndOffset: true });
  const ses = (messages.sessionMesgs || [])[0];
  const sport = ses?.sport ?? messages.sportMesgs?.[0]?.sport;
  if (!SPORTOVI.has(sport)) return null;
  const sub = ses?.subSport ?? messages.sportMesgs?.[0]?.subSport ?? 'generic';
  const zapisi = (messages.recordMesgs || []).filter(r => r.timestamp && r.distance != null);
  if (zapisi.length < 10) return null;
  const t0 = +new Date(zapisi[0].timestamp);
  const t = [], d = [], hr = [], brz = [], alt = [], kad = [], snaga = [];
  let poslD = -Infinity;
  for (const r of zapisi) {
    const tt = (+new Date(r.timestamp) - t0) / 1000;
    if (t.length && tt <= t[t.length - 1]) continue;
    const dd = Math.max(r.distance, poslD === -Infinity ? r.distance : poslD); // distanca ne sme da opada
    t.push(tt); d.push(dd); hr.push(r.heartRate ?? null); brz.push(r.enhancedSpeed ?? r.speed ?? null); alt.push(r.enhancedAltitude ?? r.altitude ?? null); kad.push(r.cadence ?? null); snaga.push(r.power ?? null); poslD = dd;
  }
  const fid = messages.fileIdMesgs?.[0] || {};
  const start = ses?.startTime ? new Date(ses.startTime) : new Date(t0);
  return obradi({ t, d, hr, brz, alt, kad, snaga }, {
    kljuc: start.toISOString() + '|' + (fid.serialNumber ?? ''),
    ime: imeFajla, start: +start, sub,
    traka: sub === 'treadmill' || sub === 'indoorRunning' || sub === 'virtualActivity',
    staza: sub === 'track',
  });
}

/** Od nizova t (s), d (m), hr izračuna sumnjive tačke i najbolja vremena po distancama (sirovo i čisto). */
export function obradi({ t, d, hr, brz = [], alt = [], kad = [], snaga = [] }, meta) {
  const n = t.length;
  const v = new Float64Array(n);
  for (let k = 1; k < n; k++) v[k] = (d[k] - d[k - 1]) / Math.max(t[k] - t[k - 1], 0.001);
  const kretanje = [];
  for (let k = 1; k < n; k++) if (v[k] > 1.2 && t[k] - t[k - 1] <= 10) kretanje.push(v[k]);
  kretanje.sort((a, b) => a - b);
  const medV = kretanje.length ? kretanje[Math.floor(kretanje.length / 2)] : 0;
  // sumnjive tačke (segment k-1 → k)
  const losa = new Uint8Array(n);
  let j0 = 0;
  for (let k = 1; k < n; k++) {
    while (t[k] - t[j0] > 10 && j0 < k - 1) j0++;
    const v10 = t[k] - t[j0] >= 5 ? (d[k] - d[j0]) / (t[k] - t[j0]) : 0;
    if (v[k] > MAX_TACKA || v10 > MAX_10S || (medV && v[k] > REL_FAKTOR * medV && v[k] > REL_MIN && (d[k] - d[k - 1]) > 15 && (brz[k] == null || brz[k] < 0.7 * v[k]))) losa[k] = 1;
  }
  // Nelogični senzori (za 100/200 m): kadenca ≥127 o/min (bajt 255 / duplo brojanje) ili >115 o/min ispod 5 m/s, snaga >800 W.
  const art = new Int32Array(n);
  for (let k = 0; k < n; k++) {
    const c = kad[k], w = snaga[k];
    const los = (c != null && (c >= 127 || (c > 115 && v[k] < 5))) || (w != null && w > 800);
    art[k] = (k ? art[k - 1] : 0) + (los ? 1 : 0);
  }
  const kum = new Int32Array(n); // kumulativni broj loših tačaka
  for (let k = 1; k < n; k++) kum[k] = kum[k - 1] + losa[k];
  // puls: prefiksne sume za prosek u deonici; prosečan puls celog trčanja
  const hS = new Float64Array(n), hC = new Int32Array(n);
  for (let k = 0; k < n; k++) { hS[k] = (k ? hS[k - 1] : 0) + (hr[k] ?? 0); hC[k] = (k ? hC[k - 1] : 0) + (hr[k] != null ? 1 : 0); }
  const hrSve = hC[n - 1] > n * 0.5 ? hS[n - 1] / hC[n - 1] : null;
  const hrDeo = (i, j) => { const c = hC[j] - (i ? hC[i - 1] : 0); return c > (j - i + 1) * 0.5 ? (hS[j] - (i ? hS[i - 1] : 0)) / c : null; };
  // Brzina sa sata (Doppler, ne zavisi od GPS distance): deonica čija je GPS brzina mnogo veća od brzine sa sata = GPS skok.
  const vS = new Float64Array(n), vC = new Int32Array(n);
  for (let k = 0; k < n; k++) { vS[k] = (k ? vS[k - 1] : 0) + (brz[k] ?? 0); vC[k] = (k ? vC[k - 1] : 0) + (brz[k] != null ? 1 : 0); }
  const bezBrzine = (i, j, vreme, D) => { const c = vC[j] - (i ? vC[i - 1] : 0); if (c < (j - i + 1) * 0.8) return false; const sv = (vS[j] - (i ? vS[i - 1] : 0)) / c; return D / vreme > 4 && sv > 0.5 && D / vreme > GPS_PROTIV_SATA * sv; };
  // Ispravljena distanca: na tački sa GPS skokom korak se zameni brzinom sa sata (ako je razumna) ili medijanom okolnih tačaka.
  const dc = Float64Array.from(d);
  for (let k = 1; k < n; k++) {
    let korak = d[k] - d[k - 1];
    if (losa[k]) {
      const dt = t[k] - t[k - 1];
      let vz = brz[k] != null && brz[k] < MAX_10S ? brz[k] : null;
      if (vz == null) { const ok = []; for (let q = Math.max(1, k - 10); q <= Math.min(n - 1, k + 10); q++) if (!losa[q]) ok.push(v[q]); ok.sort((x, y) => x - y); vz = ok.length ? ok[Math.floor(ok.length / 2)] : medV; }
      korak = Math.min(korak, vz * dt);
    }
    dc[k] = dc[k - 1] + korak;
  }
  const najbrze = (dd, iskljuci) => {
    const ukupno = dd[n - 1] - dd[0], out = {};
    for (const D of DISTANCE_TR) {
      if (ukupno < D) continue;
      let naj = null, i = 0;
      for (let j = 1; j < n; j++) {
        if (dd[j] - dd[0] < D) continue;
        while (i + 1 < j && dd[j] - dd[i + 1] >= D) i++;
        const cilj = dd[j] - D, raz = dd[i + 1] - dd[i];
        const ts = raz > 0 ? t[i] + (t[i + 1] - t[i]) * Math.min(1, Math.max(0, (cilj - dd[i]) / raz)) : t[i];
        const vreme = t[j] - ts;
        if (vreme <= 0) continue;
        if (iskljuci && iskljuci(i, j, vreme, D)) continue;
        if (!naj || vreme < naj.vreme) naj = { vreme, od: ts, odM: cilj - dd[0], i, j };
      }
      if (naj) out[D] = naj;
    }
    return out;
  };
  const sazmi = (x, los) => {
    if (!x) return null;
    const h = hrDeo(x.i, x.j);
    const vis = alt[x.i] != null && alt[x.j] != null ? Math.round(alt[x.j] - alt[x.i]) : null;
    return { vreme: Math.round(x.vreme * 10) / 10, od: Math.round(x.od), odM: Math.round(x.odM), hr: h != null ? Math.round(h) : null, vis, sumnjivo: los };
  };
  const sir = najbrze(d, null);
  // 100/200 m: samo deonice bez ijednog GPS skoka, bez nelogične kadence/snage i bez nagiba većeg od 2%.
  const kratkaLosa = (i, j, D) => kum[j] - kum[i] > 0 || art[j] - (i ? art[i - 1] : 0) > 0 ||
    (alt[i] != null && alt[j] != null && Math.abs(alt[j] - alt[i]) / D > MAX_NAGIB);
  const cis = najbrze(dc, (i, j, vreme, D) => bezBrzine(i, j, vreme, D) || (PROCENA.has(D) && kratkaLosa(i, j, D)));
  const najbolje = {};
  for (const D of DISTANCE_TR) {
    if (!sir[D] && !cis[D]) continue;
    const x = sir[D];
    const losSir = x ? (kum[x.j] - kum[x.i] > 0 || bezBrzine(x.i, x.j, x.vreme, D)) : false;
    const c = cis[D];
    const ispravljeno = c ? kum[c.j] - kum[c.i] > 0 : false;
    najbolje[D] = { sirovo: sazmi(x, losSir), cisto: c ? { ...sazmi(c, false), ispravljeno } : null };
  }
  const ukupno = d[n - 1] - d[0];
  return {
    ...meta,
    alg: ALG_TR,
    distanca: Math.round(ukupno), trajanje: Math.round(t[n - 1] - t[0]),
    sumnjivih: kum[n - 1],
    skokovi: [...losa.keys()].filter(k => losa[k]).slice(0, 20).map(k => ({ t: Math.round(t[k]), m: Math.round(d[k] - d[0]), v: Math.round(v[k] * 10) / 10 })),
    najbolje,
  };
}

/** Rekordi po distanci: ukupno (sve godine) i po godini. aktivnosti: rezultati citajTrcanje. opcije: {traka, iskljucene:Set} */
export function rekordiTrcanja(aktivnosti, { traka = false, iskljucene = new Set() } = {}) {
  const rez = { ukupno: {}, godine: {}, broj: 0 };
  for (const a of aktivnosti) {
    if (iskljucene.has(a.kljuc) || (a.traka && !traka)) continue;
    rez.broj++;
    const god = new Date(a.start).getFullYear();
    if (!rez.najduze || a.distanca > rez.najduze.distanca) rez.najduze = a;
    for (const D of DISTANCE_TR) {
      const b = a.najbolje?.[D]; if (!b) continue;
      for (const [cilj, k] of [[rez.ukupno, 'sve'], [rez.godine[god] ||= {}, god]]) {
        const m = cilj[D] ||= { sirovo: null, cisto: null };
        if (b.sirovo && (!m.sirovo || b.sirovo.vreme < m.sirovo.vreme)) m.sirovo = { ...b.sirovo, a };
        if (b.cisto && (!m.cisto || b.cisto.vreme < m.cisto.vreme)) m.cisto = { ...b.cisto, a };
        void k;
      }
    }
  }
  // istorija: hronološki, svaki put kad je čisti rekord oboren
  rez.istorija = [];
  const sortirano = aktivnosti.filter(a => !iskljucene.has(a.kljuc) && !(a.traka && !traka)).sort((x, y) => x.start - y.start);
  const najbolji = {};
  for (const a of sortirano) for (const D of DISTANCE_TR) {
    const c = a.najbolje?.[D]?.cisto; if (!c) continue;
    if (!najbolji[D] || c.vreme < najbolji[D].vreme) { rez.istorija.push({ D, ...c, a, pre: najbolji[D]?.vreme ?? null }); najbolji[D] = c; }
  }
  rez.istorija.reverse();
  return rez;
}

export function formatTr(s, D) {
  if (s == null) return '–';
  if (D && D <= 400 && s < 600) { const z = Math.round(s * 10) / 10, m = Math.floor(z / 60), sek = (z - m * 60).toFixed(1); return m ? `${m}:${sek.padStart(4, '0')}` : sek; }
  const c = Math.round(s), h = Math.floor(c / 3600), m = Math.floor(c / 60) % 60, sek = c % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(sek).padStart(2, '0')}` : `${m}:${String(sek).padStart(2, '0')}`;
}
export function tempoKm(vreme, D) {
  const s = Math.round(vreme / D * 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}/km`;
}

const R_ZEMLJE = 6371008.8;
function haversin(la1, lo1, la2, lo2) {
  const r = Math.PI / 180, a = Math.sin((la2 - la1) * r / 2) ** 2 + Math.cos(la1 * r) * Math.cos(la2 * r) * Math.sin((lo2 - lo1) * r / 2) ** 2;
  return 2 * R_ZEMLJE * Math.asin(Math.min(1, Math.sqrt(a)));
}

/** TCX ili GPX (npr. aktivnosti uvezene iz Huawei/Strava): tačke sa vremenom, pozicijom, distancom i pulsom.
 *  jeTrcanje: true kad se zna da je trčanje (ekstenzija zna tip iz Garmin-a); inače se gleda Sport / type. */
export function citajXml(tekst, imeFajla = '', jeTrcanje = null) {
  const gpx = /<gpx[\s>]/.test(tekst.slice(0, 2000));
  const sportTxt = gpx ? (tekst.match(/<type>([^<]*)<\/type>/) || [])[1] : (tekst.match(/<Activity[^>]*Sport="([^"]*)"/) || [])[1];
  const run = jeTrcanje ?? /run|lauf|trč/i.test(sportTxt || '');
  if (!run) return null;
  const tacke = gpx ? tekst.split(/<trkpt\b/).slice(1) : tekst.split(/<Trackpoint>/).slice(1);
  const t = [], d = [], hr = [], alt = [];
  let t0 = null, poslLa = null, poslLo = null, zbir = 0, poslD = 0;
  for (const p of tacke) {
    const vr = (p.match(gpx ? /<time>([^<]+)<\/time>/ : /<Time>([^<]+)<\/Time>/) || [])[1];
    if (!vr) continue;
    const ms = Date.parse(vr); if (!isFinite(ms)) continue;
    const la = +(gpx ? (p.match(/lat="([-\d.]+)"/) || [])[1] : (p.match(/<LatitudeDegrees>([-\d.]+)</) || [])[1]);
    const lo = +(gpx ? (p.match(/lon="([-\d.]+)"/) || [])[1] : (p.match(/<LongitudeDegrees>([-\d.]+)</) || [])[1]);
    const dm = gpx ? NaN : +((p.match(/<DistanceMeters>([\d.]+)</) || [])[1]);
    const h = +((p.match(/<(?:\w+:)?(?:hr|HeartRateBpm)>\s*(?:<Value>)?(\d+)/) || [])[1]);
    const el = +((p.match(gpx ? /<ele>([-\d.]+)</ : /<AltitudeMeters>([-\d.]+)</) || [])[1]);
    if (isFinite(la) && isFinite(lo) && la && lo) { if (poslLa != null) zbir += haversin(poslLa, poslLo, la, lo); poslLa = la; poslLo = lo; }
    let dd = isFinite(dm) ? dm : zbir;
    if (!isFinite(dm) && poslLa == null) continue;
    if (t0 == null) t0 = ms;
    const tt = (ms - t0) / 1000;
    if (t.length && tt <= t[t.length - 1]) continue;
    dd = Math.max(dd, poslD); poslD = dd;
    t.push(tt); d.push(dd); hr.push(isFinite(h) && h > 0 ? h : null); alt.push(isFinite(el) ? el : null);
  }
  if (t.length < 10 || d[d.length - 1] - d[0] < 100) return null;
  const start = new Date(t0);
  return obradi({ t, d, hr, alt }, { kljuc: start.toISOString() + '|xml', ime: imeFajla, start: +start, sub: 'generic', traka: false, staza: false });
}
