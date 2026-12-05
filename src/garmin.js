// Content script za Chrome ekstenziju: radi na connect.garmin.com dok je korisnik prijavljen.
// Koristi postojeću sesiju (kolačići + CSRF token sa stranice), čita listu aktivnosti, preuzima originalne FIT
// fajlove plivanja u bazenu i izračunava dužine. Ništa ne ide nigde osim između browsera i Garmin-a.
import { configure, ZipReader, Uint8ArrayReader, Uint8ArrayWriter } from '@zip.js/zip.js';
import { citajFit } from './core.js';

configure({ useWebWorkers: false });
let API = location.origin + '/gc-api';
const KES = 'plivanja-v1';
let poslednjiOdgovor = '';

(async () => {
  if (window.__rekordiRadi) { try { chrome.runtime.sendMessage({ tip: 'napredak', tekst: 'Učitavanje je već u toku…' }); } catch { /* */ } return; }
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
        if (!r.ok) throw new Error(`Garmin odgovor ${r.status} na ${new URL(url).pathname}`);
        return kao === 'json' ? r.json() : new Uint8Array(await r.arrayBuffer());
      }
      throw new Error('Garmin trenutno ne odgovara (previše zahteva). Probaj ponovo za par minuta.');
    };

    // 1) Lista aktivnosti, filtriramo plivanja u bazenu.
    ui.tekst('Čitam listu aktivnosti…');
    const plivanjaLista = [];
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
      for (const a of strana) if ((a.activityType?.typeKey || '') === 'lap_swimming') plivanjaLista.push(a);
      ui.tekst(`Čitam listu aktivnosti… ${ukupno} pregledano, ${plivanjaLista.length} plivanja u bazenu`);
      if (strana.length < 100) break;
    }

    // 2) FIT fajlovi (keširano: drugi put se preuzimaju samo nova plivanja).
    const kes = (await chrome.storage.local.get(KES))[KES] || {};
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
        ui.tekst(`Preuzimam plivanje ${i} od ${plivanjaLista.length}…`);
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
      ui.napredak(i / plivanjaLista.length);
    }
    await chrome.storage.local.set({ [KES]: kes, 'poslednji-rezultat': { plivanja, connect, pregledano: ukupno, greske: [], vreme: Date.now() } });
    ui.tekst(`Gotovo: ${plivanja.length} plivanja u bazenu. Otvaram rekorde…`);
    chrome.runtime.sendMessage({ tip: 'otvori-rezultate' });
    setTimeout(() => ui.ukloni(), 4000);
  } catch (e) {
    ui.greska(e.message === 'PRIJAVA'
      ? 'Nisi prijavljen na Garmin Connect (ili je sesija istekla). Prijavi se na Garmin Connect, pa ponovo klikni „Učitaj moja plivanja iz Garmin-a”.' + (poslednjiOdgovor ? ` (Garmin: ${poslednjiOdgovor})` : '')
      : 'Greška: ' + e.message);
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
    .k{font:16px/1.4 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;background:#fff;color:#1a1a1a;border-radius:14px;box-shadow:0 8px 30px rgba(0,0,0,.25);padding:16px 18px;width:330px;border-top:6px solid #1565d8}
    b{font-size:18px} .t{margin:8px 0} .bar{height:8px;background:#e8f0fc;border-radius:4px;overflow:hidden} .bar i{display:block;height:100%;width:0;background:#1565d8;transition:width .2s}
    .g{color:#a12a1c;font-weight:600} button{all:unset;cursor:pointer;float:right;color:#888;font-size:20px;line-height:1}</style>
    <div class="k"><button title="Zatvori">×</button><b>🏊 Rekordi po stilu</b><div class="t"></div><div class="bar"><i></i></div></div>`;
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
