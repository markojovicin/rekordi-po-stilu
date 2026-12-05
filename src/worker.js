// Web Worker: čita fajlove (FIT ili zip, i zip u zipu) i vraća plivanja u bazenu. Sve ostaje u browseru.
import { configure, ZipReader, BlobReader, BlobWriter, Uint8ArrayWriter, TextWriter } from '@zip.js/zip.js';
import { brzoJePlivanjeUBazenu, citajFit } from './core.js';

configure({ useWebWorkers: false });

let stanje;
function javi(force) {
  const t = Date.now();
  if (!force && t - stanje.poslednje < 150) return;
  stanje.poslednje = t;
  postMessage({ tip: 'napredak', pregledano: stanje.pregledano, plivanja: stanje.plivanja.length, trenutno: stanje.trenutno });
}

async function obradiFit(bytes, ime) {
  stanje.pregledano++;
  if (!brzoJePlivanjeUBazenu(bytes)) return;
  try {
    const r = citajFit(bytes, ime);
    if (r && r.duzine.length) stanje.plivanja.push(r);
  } catch (e) { stanje.greske.push(ime + ': ' + e.message); }
}

function skupiConnect(obj) {
  // summarizedActivities*.json iz punog izvoza: dužina bazena kako je u Garmin Connect-u (i posle ručne izmene) + naziv.
  const stek = [obj];
  while (stek.length) {
    const x = stek.pop();
    if (Array.isArray(x)) { for (const y of x) stek.push(y); continue; }
    if (!x || typeof x !== 'object') continue;
    if (x.activityId != null && (x.beginTimestamp != null || x.startTimeGmt != null)) {
      const tip = (x.activityType?.typeKey || x.activityType || x.sportType || '') + '';
      if (/lap_swimming|pool/i.test(tip) || x.poolLength) {
        let bazen = x.poolLength != null ? +x.poolLength : null;
        if (bazen != null && bazen > 300) bazen = bazen / 100; // centimetri
        const jed = (x.unitOfPoolLength?.unitKey || '').toLowerCase().startsWith('yard') ? 'yd' : 'm';
        stanje.connect.push({ id: String(x.activityId), start: +(x.beginTimestamp ?? x.startTimeGmt), bazen, jedinica: jed, naziv: x.name || x.activityName || '' });
      }
      continue;
    }
    for (const k in x) if (x[k] && typeof x[k] === 'object') stek.push(x[k]);
  }
}

async function obradiZip(blob, putanja) {
  const reader = new ZipReader(new BlobReader(blob));
  let entries;
  try { entries = await reader.getEntries(); } catch (e) { stanje.greske.push(putanja + ': nije ispravan zip'); return; }
  for (const e of entries) {
    if (e.directory) continue;
    const ime = e.filename;
    const malo = ime.toLowerCase();
    stanje.trenutno = ime.split('/').pop();
    try {
      if (malo.endsWith('.fit')) {
        if (e.uncompressedSize < 14) { stanje.pregledano++; continue; }
        await obradiFit(await e.getData(new Uint8ArrayWriter()), ime.split('/').pop());
      } else if (malo.endsWith('.zip')) {
        await obradiZip(await e.getData(new BlobWriter()), ime);
      } else if (malo.endsWith('.json') && malo.includes('summarizedactivities')) {
        skupiConnect(JSON.parse(await e.getData(new TextWriter())));
      }
    } catch (err) { stanje.greske.push(ime + ': ' + err.message); }
    javi();
  }
  await reader.close();
}

onmessage = async ({ data }) => {
  stanje = { pregledano: 0, plivanja: [], connect: [], greske: [], poslednje: 0, trenutno: '' };
  for (const f of data.fajlovi) {
    const malo = f.name.toLowerCase();
    stanje.trenutno = f.name;
    javi(true);
    try {
      if (malo.endsWith('.zip')) await obradiZip(f, f.name);
      else if (malo.endsWith('.fit')) await obradiFit(new Uint8Array(await f.arrayBuffer()), f.name);
      else if (malo.endsWith('.json')) skupiConnect(JSON.parse(await f.text()));
      else stanje.greske.push(f.name + ': nije FIT ni zip');
    } catch (err) { stanje.greske.push(f.name + ': ' + err.message); }
  }
  javi(true);
  postMessage({ tip: 'gotovo', plivanja: stanje.plivanja, connect: stanje.connect, greske: stanje.greske, pregledano: stanje.pregledano });
};
