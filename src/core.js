// Logika za "Rekordi po stilu" – deli je aplikacija u browseru i test u Node-u.
import { Decoder, Stream } from '@garmin/fitsdk';

export const STILOVI = ['slobodno', 'ledno', 'prsno', 'delfin', 'mesovito'];
export const NAZIV_STILA = { slobodno: 'Slobodno', ledno: 'Leđno', prsno: 'Prsno', delfin: 'Delfin', mesovito: 'Mešovito' };
export const DISTANCE = [50, 100, 200, 400, 750, 800, 1000, 1500, 2000];
const FIT_U_STIL = { freestyle: 'slobodno', backstroke: 'ledno', breaststroke: 'prsno', butterfly: 'delfin' };
const IM_REDOSLED = ['delfin', 'ledno', 'prsno', 'slobodno'];
// Najveća brzina koja je ljudski moguća za jednu dužinu (m/s), malo iznad svetskih rekorda (50 m).
const MAX_BRZINA = { slobodno: 2.5, delfin: 2.35, ledno: 2.2, prsno: 1.95 };
export const PRAG_MEDIJANE = 0.7;
export const YARD = 0.9144;

/** Brza provera bez punog dekodiranja: da li je FIT plivanje u bazenu (sub_sport = lap_swimming)?
 *  Prolazi kroz zapise i čita samo poruke sport (12) i session (18). */
export function brzoJePlivanjeUBazenu(b) {
  try {
    if (b.length < 14) return false;
    const hs = b[0];
    if (b[8] !== 0x2e || b[9] !== 0x46 || b[10] !== 0x49 || b[11] !== 0x54) return false;
    const dataSize = b[4] | (b[5] << 8) | (b[6] << 16) | (b[7] << 24);
    const kraj = Math.min(b.length, hs + dataSize);
    const defs = [];
    let i = hs, nasao = false;
    while (i < kraj) {
      const h = b[i++];
      if (h & 0x80) { // kompresovani timestamp
        const d = defs[(h >> 5) & 3]; if (!d) return nasao;
        if (d.cilj) { if (proveri(b, i, d)) return true; nasao = true; }
        i += d.vel; continue;
      }
      const lok = h & 0x0f;
      if (h & 0x40) { // definicija
        const arch = b[i + 1];
        const gmn = arch ? (b[i + 2] << 8) | b[i + 3] : b[i + 2] | (b[i + 3] << 8);
        const nf = b[i + 4]; let p = i + 5, vel = 0; const polja = [];
        for (let k = 0; k < nf; k++) { polja.push([b[p], vel]); vel += b[p + 1]; p += 3; }
        if (h & 0x20) { const nd = b[p++]; for (let k = 0; k < nd; k++) { vel += b[p + 1]; p += 3; } }
        defs[lok] = { gmn, vel, polja, cilj: gmn === 12 || gmn === 18 };
        i = p; continue;
      }
      const d = defs[lok]; if (!d) return false;
      if (d.cilj) { if (proveri(b, i, d)) return true; nasao = true; }
      i += d.vel;
    }
    return false;
  } catch { return true; } // u nedoumici: pun pregled
}
function proveri(b, i, d) {
  const sub = d.gmn === 12 ? 1 : 6;
  for (const [num, off] of d.polja) if (num === sub) return b[i + off] === 17;
  return false;
}

/** Pročita FIT bajtove. Vraća null ako to nije plivanje u bazenu sa dužinama. */
export function citajFit(bytes, imeFajla = '') {
  const stream = Stream.fromByteArray(bytes);
  if (!Decoder.isFIT(stream)) return null;
  const { messages } = new Decoder(stream).read({ expandComponents: false, mergeHeartRates: false });
  const sesije = messages.sessionMesgs || [];
  const s = sesije.find(x => x.subSport === 'lapSwimming') ||
    (sesije.length === 0 && (messages.sportMesgs || []).find(x => x.subSport === 'lapSwimming') ? {} : null);
  if (!s) return null;
  const duzineMsg = (messages.lengthMesgs || []).slice().sort((a, b) => (a.messageIndex ?? 0) - (b.messageIndex ?? 0));
  const start = s.startTime || messages.activityMesgs?.[0]?.timestamp || messages.fileIdMesgs?.[0]?.timeCreated;
  const duzine = duzineMsg.map(l => ({
    aktivna: l.lengthType === 'active',
    stil: l.lengthType === 'active' ? (FIT_U_STIL[l.swimStroke] || (l.swimStroke ? 'drill' : 'nepoznat')) : 'pauza',
    t: naStotinke(l.totalTimerTime ?? l.totalElapsedTime ?? 0),
    ...(l.lengthType === 'active' && l.totalStrokes > 0 ? { z: l.totalStrokes } : {}),
  }));
  const fid = messages.fileIdMesgs?.[0] || {};
  return {
    kljuc: (start ? new Date(start).toISOString() : '') + '|' + (fid.serialNumber ?? '') ,
    ime: imeFajla,
    start: start ? new Date(start) : null,
    bazenFit: s.poolLength ?? null,             // uvek u metrima
    jedinica: s.poolLengthUnit === 'statute' ? 'yd' : 'm',
    duzine,
  };
}

/** Zaokruži na stotinke tačno kao Python round(x, 2): po tačnoj binarnoj vrednosti, polovine na parnu cifru. */
export function naStotinke(x) {
  if (!isFinite(x)) return 0;
  const [ceo, dec = ''] = Math.abs(x).toPrecision(21).split('.');
  const d = (dec + '0'.repeat(25)).slice(0, 25);
  let c = BigInt(ceo) * 100n + BigInt(d.slice(0, 2));
  const ostatak = d.slice(2);
  const pola = '5' + '0'.repeat(ostatak.length - 1);
  if (ostatak > pola || (ostatak === pola && c % 2n === 1n)) c += 1n;
  return (x < 0 ? -1 : 1) * Number(c) / 100;
}

/** Oznaka kategorije bazena, npr. "25 m" ili "25 yd". */
export function oznakaBazena(metri, jedinica) {
  if (jedinica === 'yd') return `${String(+(metri / YARD).toFixed(1)).replace('.', ',')} yd`;
  return `${String(+metri.toFixed(1)).replace('.', ',')} m`;
}

export function jeUobicajenBazen(metri, jedinica) {
  if (jedinica === 'yd') return Math.abs(metri / YARD - 25) < 0.05;
  return [20, 25, 33.33, 50].some(x => Math.abs(metri - x) < 0.05) || !!blizuStandarda(metri, jedinica);
}

/** Bazen do 3% duži/kraći od standardnog (npr. 20,5 m po širini olimpijskog bazena): vraća standardnu dužinu u metrima. */
export function blizuStandarda(metri, jedinica) {
  if (jedinica === 'yd') return null;
  for (const x of [20, 25, 50]) {
    const r = Math.abs(metri - x) / x;
    if (r > 1e-6 && r <= 0.03) return x;
  }
  return null;
}

function medijana(niz) {
  const a = niz.slice().sort((x, y) => x - y), n = a.length;
  if (!n) return null;
  return n % 2 ? a[(n - 1) / 2] : (a[n / 2 - 1] + a[n / 2]) / 2;
}

/** Medijana svakog stila za kategoriju bazena, preko svih plivanja (rezerva kad plivanje ima malo dužina tog stila). */
export function medijaneBazena(plivanja) {
  const m = {};
  for (const p of plivanja) {
    if (!p.bazen) continue;
    const kat = oznakaBazena(p.bazen, p.jedinica);
    for (const d of p.duzine) if (d.aktivna && FIT_STILOVI.has(d.stil)) ((m[kat] ||= {})[d.stil] ||= []).push(d.t);
  }
  for (const k in m) for (const st in m[k]) m[k][st] = medijana(m[k][st]);
  return m;
}

export const MIN_DUZINA_ZA_MEDIJANU = 4;
// Brza dužina sa punim brojem zaveslaja je stvaran sprint, ne lažni okret (kod lažnog okreta zaveslaji se podele na dva dela).
const PRAG_ZAVESLAJA = 0.8, MIN_MEDIJANA_ZAVESLAJA = 6, DONJI_PRAG_SPRINTA = 0.55, DUGA_SUSEDNA = 1.25;

/** Označi sumnjive dužine u jednom plivanju.
 *  Sumnjiva = kraća od 70% medijane tog stila u tom plivanju (ako plivanje ima manje od 4 dužine tog stila,
 *  uzima se medijana tog stila u svim plivanjima u bazenu iste dužine), ili brža od ljudski mogućeg.
 *  Izuzetak: kratka dužina sa uobičajenim brojem zaveslaja (≥80% medijane zaveslaja), bez predugačke susedne dužine
 *  (to bi bio pomeren okret), ne kraća od 55% medijane i bar 70% medijane ostalih dužina istog niza između dve pauze
 *  (bar 2 dužine) – to je stvaran sprint u brzoj seriji. */
export function oznaciSumnjive(duzine, bazen, medBazena = {}) {
  const poStilu = {}, zav = {};
  for (const d of duzine) if (d.aktivna && FIT_STILOVI.has(d.stil)) {
    (poStilu[d.stil] ||= []).push(d.t);
    if (d.z > 0) (zav[d.stil] ||= []).push(d.z);
  }
  const med = {}, medZ = {};
  for (const k in poStilu) med[k] = poStilu[k].length >= MIN_DUZINA_ZA_MEDIJANU ? medijana(poStilu[k]) : (medBazena[k] ?? medijana(poStilu[k]));
  for (const k in zav) if (zav[k].length >= MIN_DUZINA_ZA_MEDIJANU) medZ[k] = medijana(zav[k]);
  const sprint = (d, i) => {
    const mz = medZ[d.stil];
    if (!(d.z > 0) || !(mz >= MIN_MEDIJANA_ZAVESLAJA) || d.z < PRAG_ZAVESLAJA * mz || d.t < DONJI_PRAG_SPRINTA * med[d.stil]) return false;
    for (const s of [duzine[i - 1], duzine[i + 1]]) if (s?.aktivna && s.stil === d.stil && s.t > DUGA_SUSEDNA * med[d.stil]) return false;
    // ostale dužine istog niza (između dve pauze) moraju biti slično brze: sprint serija, a ne jedna izdvojena dužina
    const ostale = [];
    for (let j = i - 1; j >= 0 && duzine[j].aktivna && duzine[j].stil === d.stil; j--) ostale.push(duzine[j].t);
    for (let j = i + 1; j < duzine.length && duzine[j].aktivna && duzine[j].stil === d.stil; j++) ostale.push(duzine[j].t);
    return ostale.length >= 2 && d.t >= PRAG_MEDIJANE * medijana(ostale);
  };
  return duzine.map((d, i) => {
    if (!d.aktivna || !FIT_STILOVI.has(d.stil) || d.potvrdjena) return { ...d, sumnjiva: false };
    let razlog = null, kod = null;
    if (d.t <= 0) { razlog = 'vreme 0'; kod = 'nula'; }
    else if (d.t < PRAG_MEDIJANE * med[d.stil] && !sprint(d, i)) { razlog = `kraća od 70% uobičajenog vremena (${med[d.stil].toFixed(1)} s)`; kod = 'kratka'; }
    else if (bazen && bazen / d.t > MAX_BRZINA[d.stil]) { razlog = 'brža od svetskog rekorda'; kod = 'brza'; }
    return { ...d, sumnjiva: !!razlog, razlog, kod, med: med[d.stil] };
  });
}
const FIT_STILOVI = new Set(['slobodno', 'ledno', 'prsno', 'delfin']);

/**
 * Izračuna rekorde.
 * plivanja: [{ id, start, bazen (m), jedinica, duzine }]
 * Vraća { [oznakaBazena]: { bazen, jedinica, rekordi: { [stil]: { [distanca]: {garmin, cist} } } } }
 */
export function izracunajRekorde(plivanja) {
  const rez = {};
  const mb = medijaneBazena(plivanja);
  for (const p of plivanja) {
    if (!p.bazen || p.bazen <= 0) continue;
    const kat = oznakaBazena(p.bazen, p.jedinica);
    const grupa = rez[kat] ||= { bazen: p.bazen, jedinica: p.jedinica, rekordi: {}, brojPlivanja: 0 };
    grupa.brojPlivanja++;
    const d = oznaciSumnjive(p.duzine, p.bazen, mb[kat]);
    najduzeBezPauze(grupa, p, d);
    for (const dist of DISTANCE) {
      let nf = dist / p.bazen, stvarna = null;
      const std = blizuStandarda(p.bazen, p.jedinica);
      if (std) { nf = dist / std; stvarna = Math.round((dist / std) * p.bazen * 10) / 10; } // približna distanca
      const n = Math.round(nf);
      if (n < 1 || Math.abs(nf - n) > 1e-6) continue;
      if (stvarna) (grupa.priblizno ||= {})[dist] = stvarna;
      for (const stil of STILOVI) {
        if (stil === 'mesovito' && n % 4) continue;
        const k = stil === 'mesovito' ? n / 4 : 0;
        for (let i = 0; i + n <= d.length; i++) {
          let ok = true, zbir = 0, sumnjiv = false;
          for (let j = 0; j < n; j++) {
            const x = d[i + j];
            const trazeni = stil === 'mesovito' ? IM_REDOSLED[Math.floor(j / k)] : stil;
            if (!x.aktivna || x.stil !== trazeni) { ok = false; break; }
            zbir += x.t; if (x.sumnjiva) sumnjiv = true;
          }
          if (!ok) continue;
          const kandidat = { vreme: zbir, start: p.start, id: p.id, ime: p.ime, kljuc: p.kljuc, od: i, duzine: d.slice(i, i + n), sumnjiv };
          const mesto = ((grupa.rekordi[stil] ||= {})[dist] ||= { garmin: null, cist: null });
          if (!mesto.garmin || zbir < mesto.garmin.vreme) mesto.garmin = kandidat;
          if (!sumnjiv && (!mesto.cist || zbir < mesto.cist.vreme)) mesto.cist = kandidat;
        }
      }
    }
  }
  return rez;
}

/** Najduži niz uzastopnih aktivnih dužina (bilo koji stil) bez pauze; pri istom broju dužina pobeđuje brži. */
function najduzeBezPauze(grupa, p, d) {
  const std = blizuStandarda(p.bazen, p.jedinica);
  for (let i = 0; i < d.length;) {
    if (!d[i].aktivna) { i++; continue; }
    let j = i, t = 0, s = 0;
    while (j < d.length && d[j].aktivna) { t += d[j].t; if (d[j].sumnjiva) s++; j++; }
    const n = j - i, naj = grupa.najduze;
    if (!naj || n > naj.n || (n === naj.n && t < naj.vreme))
      grupa.najduze = { n, metri: Math.round(n * (std || p.bazen) * 10) / 10, stvarno: std ? Math.round(n * p.bazen * 10) / 10 : null,
        vreme: t, start: p.start, id: p.id, ime: p.ime, kljuc: p.kljuc, od: i, duzine: d.slice(i, j), sumnjivih: s };
    i = j;
  }
}

export function formatVreme(s) {
  if (s == null) return '–';
  const c = Math.round(s * 100);
  const h = Math.floor(c / 360000), m = Math.floor(c / 6000) % 60, sec = Math.floor(c / 100) % 60, cs = c % 100;
  const p2 = x => String(x).padStart(2, '0');
  return (h ? `${h}:${p2(m)}` : `${m}`) + `:${p2(sec)}.${p2(cs)}`;
}
