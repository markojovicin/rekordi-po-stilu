// Content script za Chrome ekstenziju: radi na connect.garmin.com dok je korisnik prijavljen.
// Koristi postojeću sesiju (kolačići + CSRF token sa stranice), čita listu aktivnosti, preuzima originalne FIT
// fajlove plivanja u bazenu i izračunava dužine. Ništa ne ide nigde osim između browsera i Garmin-a.
import { configure, ZipReader, Uint8ArrayReader, Uint8ArrayWriter } from '@zip.js/zip.js';
import { citajFit } from './core.js';
import { citajTrcanje, citajXml, ALG_TR } from './trcanje.js';

configure({ useWebWorkers: false });
let API = location.origin + '/gc-api';
const KES = 'plivanja-v2'; // v2: dužine imaju i broj zaveslaja (z)
const KES_TR = 'trcanja-alg' + ALG_TR;
const TIPOVI_TR = new Set(['running', 'track_running', 'street_running', 'treadmill_running', 'trail_running', 'indoor_running', 'virtual_run', 'ultra_run', 'obstacle_run']);
let poslednjiOdgovor = '';
let jezik = /^(sr|hr|bs|sh|me|cnr)\b/i.test(navigator.language || '') ? 'sr' : 'en';
const L = (sr, en) => (jezik === 'sr' ? sr : en);

(async () => {
  try { const j = (await chrome.storage.local.get('lapform:jezik'))['lapform:jezik']; if (j) jezik = j; } catch { /* */ }
  if (window.__rekordiRadi) { try { chrome.runtime.sendMessage({ tip: 'napredak', tekst: L('Učitavanje je već u toku…', 'Already loading…') }); } catch { /* */ } return; }
  window.__rekordiRadi = true;
  const ui = napraviPanel();
  try {
    const csrf = nadjiCsrf();
    const zaglavlja = { accept: 'application/json, */*', 'cache-control': 'no-cache' };
    if (csrf) zaglavlja['connect-csrf-token'] = csrf;
    const uzmi = async (url, kao) => {
      for (let pokusaj = 0; pokusaj < 4; pokusaj++) {
        const r = await fetch(url, { credentials: 'include', headers: zaglavlja });
        if (r.status === 429 || r.status >= 500) { await spavaj(3000 * (pokusaj + 1)); continue; }
        if (r.status === 401 || r.status === 403) { poslednjiOdgovor = `${r.status} ${new URL(url).pathname}`; throw new Error('PRIJAVA'); }
        if (!r.ok) throw new Error(L(`Garmin odgovor ${r.status} na ${new URL(url).pathname}`, `Garmin answered ${r.status} for ${new URL(url).pathname}`));
        return kao === 'json' ? r.json() : new Uint8Array(await r.arrayBuffer());
      }
      throw new Error(L('Garmin trenutno ne odgovara (previše zahteva). Probaj ponovo za par minuta.', 'Garmin is not answering right now (too many requests). Try again in a few minutes.'));
    };

    // 1) Lista aktivnosti, filtriramo plivanja u bazenu.
    ui.tekst(L('Čitam listu aktivnosti…', 'Reading activity list…'));
    const plivanjaLista = [], trcanjaLista = [];
    let ukupno = 0;
    // Garmin je API premeštao (/proxy → /gc-api); probaj oba.
    let prvaGreska = null, nasao = false;
    for (const baza of ['/gc-api', '/proxy']) {
      try { await uzmi(`${location.origin}${baza}/activitylist-service/activities/search/activities?limit=1&start=0`, 'json'); API = location.origin + baza; nasao = true; break; }
      catch (e) { prvaGreska ||= e; }
    }
    if (!nasao) throw prvaGreska;
    for (let start = 0; start < 50000; start += 100) {
      const strana = await uzmi(`${API}/activitylist-service/activities/search/activities?limit=100&start=${start}`, 'json');
      if (!Array.isArray(strana)) throw new Error('PRIJAVA');
      ukupno += strana.length;
      for (const a of strana) { const tk = a.activityType?.typeKey || ''; if (tk === 'lap_swimming') plivanjaLista.push(a); else if (TIPOVI_TR.has(tk)) trcanjaLista.push(a); }
      ui.tekst(L(`Čitam listu aktivnosti… ${ukupno} pregledano, ${plivanjaLista.length} plivanja u bazenu, ${trcanjaLista.length} trčanja`, `Reading activity list… ${ukupno} checked, ${plivanjaLista.length} pool swims, ${trcanjaLista.length} runs`));
      if (strana.length < 100) break;
    }

    // 2) FIT fajlovi (keširano: drugi put se preuzimaju samo nova plivanja).
    const kes = (await chrome.storage.local.get(KES))[KES] || {};
    chrome.storage.local.remove('plivanja-v1').catch?.(() => {});
    const connect = [], plivanja = [];
    let i = 0, preskoceno = 0;
    for (const a of plivanjaLista) {
      i++;
      const id = String(a.activityId);
      let bazen = a.poolLength != null ? +a.poolLength : null;
      if (bazen != null && bazen > 300) bazen /= 100;
      const jed = (a.unitOfPoolLength?.unitKey || '').toLowerCase().startsWith('yard') ? 'yd' : 'm';
      connect.push({ id, start: +a.beginTimestamp || Date.parse(a.startTimeGMT + 'Z'), bazen, jedinica: jed, naziv: a.activityName || '' });
      let p = kes[id];
      if (!p) {
        ui.tekst(L(`Preuzimam plivanje ${i} od ${plivanjaLista.length}…`, `Downloading swim ${i} of ${plivanjaLista.length}…`));
        try {
          const zipBytes = await uzmi(`${API}/download-service/files/activity/${id}`, 'bin');
          p = await izZipa(zipBytes, id);
        } catch (e) {
          if (e.message === 'PRIJAVA') throw e;
          p = null;
        }
        kes[id] = p || { prazno: true };
        if (i % 10 === 0) await chrome.storage.local.set({ [KES]: kes });
        await spavaj(150);
      }
      if (p && !p.prazno) plivanja.push(p); else preskoceno++;
      ui.napredak(i / (plivanjaLista.length + trcanjaLista.length));
    }
    // 3) Trčanja: čuva se samo sažetak (najbolja vremena), ne ceo FIT.
    const kesTr = (await chrome.storage.local.get(KES_TR))[KES_TR] || {};
    chrome.storage.local.remove(['trcanja-v1', ...Array.from({ length: ALG_TR }, (_, k) => 'trcanja-alg' + k)]).catch?.(() => {});
    const trcanja = [];
    let k = 0;
    for (const a of trcanjaLista) {
      k++;
      const id = String(a.activityId);
      let p = kesTr[id];
      if (!p) {
        ui.tekst(L(`Preuzimam trčanje ${k} od ${trcanjaLista.length}…`, `Downloading run ${k} of ${trcanjaLista.length}…`));
        try { p = await trcanjeIzZipa(await uzmi(`${API}/download-service/files/activity/${id}`, 'bin'), id); }
        catch (e) { if (e.message === 'PRIJAVA') throw e; p = null; }
        kesTr[id] = p || { prazno: true };
        if (k % 10 === 0) await chrome.storage.local.set({ [KES_TR]: kesTr });
        await spavaj(150);
      }
      if (p && !p.prazno) trcanja.push({ ...p, id, naziv: a.activityName || '' });
      ui.napredak((plivanjaLista.length + k) / (plivanjaLista.length + trcanjaLista.length));
    }
    await chrome.storage.local.set({ [KES_TR]: kesTr });
    await chrome.storage.local.set({ [KES]: kes, 'poslednji-rezultat': { plivanja, trcanja, connect, pregledano: ukupno, greske: [], vreme: Date.now() } });
    ui.tekst(L(`Gotovo: ${plivanja.length} plivanja u bazenu i ${trcanja.length} trčanja. Otvaram rekorde…`, `Done: ${plivanja.length} pool swims and ${trcanja.length} runs. Opening your records…`));
    chrome.runtime.sendMessage({ tip: 'otvori-rezultate' });
    setTimeout(() => ui.ukloni(), 4000);
  } catch (e) {
    ui.greska(e.message === 'PRIJAVA'
      ? L('Nisi prijavljen na Garmin Connect (ili je sesija istekla). Prijavi se na Garmin Connect, pa ponovo klikni „Učitaj iz Garmin Connect-a”.', 'You are not signed in to Garmin Connect (or the session expired). Sign in to Garmin Connect, then click “Load from Garmin Connect” again.') + (poslednjiOdgovor ? ` (Garmin: ${poslednjiOdgovor})` : '')
      : L('Greška: ', 'Error: ') + e.message);
  } finally {
    window.__rekordiRadi = false;
  }
})();

async function izZipa(bytes, id) {
  let fit = bytes;
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) { // zip
    const es = await new ZipReader(new Uint8ArrayReader(bytes)).getEntries();
    const e = es.find(x => /\.fit$/i.test(x.filename));
    if (!e) return null;
    fit = await e.getData(new Uint8ArrayWriter());
  }
  const r = citajFit(fit, id + '.fit');
  if (!r || !r.duzine.length) return null;
  return { ...r, start: r.start ? +r.start : null };
}

async function trcanjeIzZipa(bytes, id) {
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) {
    const es = await new ZipReader(new Uint8ArrayReader(bytes)).getEntries();
    const f = es.find(x => /\.fit$/i.test(x.filename));
    if (f) return citajTrcanje(await f.getData(new Uint8ArrayWriter()), id + '.fit');
    const x = es.find(e => /\.(tcx|gpx)$/i.test(e.filename));
    if (x) return citajXml(new TextDecoder().decode(await x.getData(new Uint8ArrayWriter())), id, true);
    return null;
  }
  return citajTrcanje(bytes, id + '.fit');
}

function nadjiCsrf() {
  return window.__rekordiCsrf || document.querySelector('meta[name="csrf-token"]')?.content || window.Garmin?.csrfToken ||
    localStorage.getItem('csrfToken') || sessionStorage.getItem('csrfToken') || null;
}

const spavaj = ms => new Promise(r => setTimeout(r, ms));

function napraviPanel() {
  const host = document.createElement('div');
  host.style.cssText = 'position:fixed;z-index:2147483647;right:20px;bottom:20px;';
  const sh = host.attachShadow({ mode: 'open' });
  sh.innerHTML = `<style>
    .k{font:15px/1.45 Inter,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;background:#0F1E32;color:#F8FAFC;border:1px solid #1E3A5F;border-radius:16px;box-shadow:0 20px 60px rgba(0,0,0,.45);padding:16px 18px;width:340px}
    .l{display:flex;align-items:center;gap:10px;font-weight:800;font-size:18px;letter-spacing:-.02em} .l i{font-style:normal;color:#00E5FF}
    .l svg{width:28px;height:28px} .t{margin:10px 0;color:#CBD5E1} .bar{height:6px;background:#1E3A5F;border-radius:3px;overflow:hidden}
    .bar i{display:block;height:100%;width:0;background:linear-gradient(90deg,#00E5FF,#0284C7);transition:width .2s}
    .g{color:#F87171;font-weight:600} button{all:unset;cursor:pointer;float:right;color:#64748B;font-size:20px;line-height:1}</style>
    <div class="k"><button title="×">×</button><div class="l"><svg viewBox="0 0 64 64"><rect x="1" y="1" width="62" height="62" rx="16" fill="#0B1A2C" stroke="#1E3A5F" stroke-width="1.5"/><path d="M12 22H52M12 32H52M12 42H52" stroke="#1E3A5F" stroke-width="3" stroke-linecap="round"/><path d="M12 22c6 0 7-6 13-6s8 6 14 6 6-3 13-3" fill="none" stroke="#00E5FF" stroke-width="3.5" stroke-linecap="round"/><path d="M12 32c6 0 7 6 13 6s8-6 14-6 6 3 13 3" fill="none" stroke="#38BDF8" stroke-width="3.5" stroke-linecap="round"/><circle cx="47" cy="47" r="8" fill="#10B981"/></svg><span>LAP<i>FORM</i></span></div><div class="t"></div><div class="bar"><i></i></div></div>`;
  document.documentElement.append(host);
  sh.querySelector('button').onclick = () => host.remove();
  const javi = m => { try { chrome.runtime.sendMessage(m).catch(() => {}); } catch { /* */ } };
  let poslednji = '';
  return {
    tekst: t => { sh.querySelector('.t').textContent = t; poslednji = t; javi({ tip: 'napredak', tekst: t }); },
    napredak: x => { sh.querySelector('i').style.width = Math.round(x * 100) + '%'; javi({ tip: 'napredak', tekst: poslednji, x }); },
    greska: t => { const e = sh.querySelector('.t'); e.textContent = t; e.className = 't g'; javi({ tip: 'greska', tekst: t }); },
    ukloni: () => host.remove(),
  };
}
