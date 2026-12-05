// Pozadina ekstenzije: pokreće učitavanje plivanja u kartici Garmin Connect-a i javlja napredak stranici sa rekordima.
const GARMIN = /^https:\/\/connect\.garmin\.com\//;
const REZULTATI = chrome.runtime.getURL('rezultati.html');

async function ubaciUcitavanje(tabId) {
  let csrf = null;
  try {
    const [{ result } = {}] = await chrome.scripting.executeScript({
      target: { tabId }, world: 'MAIN',
      func: () => document.querySelector('meta[name="csrf-token"]')?.content || window.Garmin?.csrfToken ||
        localStorage.getItem('csrfToken') || sessionStorage.getItem('csrfToken') || null,
    });
    csrf = result;
  } catch (e) { console.warn('CSRF:', e); }
  await chrome.scripting.executeScript({ target: { tabId }, func: t => { window.__rekordiCsrf = t; }, args: [csrf] });
  await chrome.scripting.executeScript({ target: { tabId }, files: ['garmin.js'] });
}

function sacekajUcitavanje(tabId, ms = 30000) {
  return new Promise(resolve => {
    let gotovo = false;
    const zavrsi = () => { if (gotovo) return; gotovo = true; clearTimeout(kraj); chrome.tabs.onUpdated.removeListener(l); resolve(); };
    const kraj = setTimeout(zavrsi, ms);
    const l = (id, info) => { if (id === tabId && info.status === 'complete') zavrsi(); };
    chrome.tabs.onUpdated.addListener(l);
    chrome.tabs.get(tabId).then(t => { if (t.status === 'complete' && t.url && !t.url.startsWith('about:')) zavrsi(); });
  });
}

async function javi(poruka) { try { await chrome.runtime.sendMessage(poruka); } catch { /* stranica sa rekordima nije otvorena */ } }

// Pronađi (ili otvori) karticu Garmin Connect-a i pokreni učitavanje u njoj.
async function ucitajIzGarmina() {
  let [tab] = await chrome.tabs.query({ url: 'https://connect.garmin.com/*' });
  if (!tab) {
    const j = (await chrome.storage.local.get('lapform:jezik'))['lapform:jezik'] === 'sr';
    await javi({ tip: 'napredak', tekst: j ? 'Otvaram Garmin Connect…' : 'Opening Garmin Connect…' });
    tab = await chrome.tabs.create({ url: 'https://connect.garmin.com/app/activities', active: false });
    await sacekajUcitavanje(tab.id);
    await new Promise(r => setTimeout(r, 1500));
    tab = await chrome.tabs.get(tab.id);
  }
  if (!tab.url || !GARMIN.test(tab.url)) {
    // Preusmereno na prijavu (sso.garmin.com).
    await chrome.tabs.update(tab.id, { active: true });
    throw new Error('PRIJAVA');
  }
  await ubaciUcitavanje(tab.id);
}

chrome.action.onClicked.addListener(async tab => {
  if (tab.url && GARMIN.test(tab.url)) {
    try { await ubaciUcitavanje(tab.id); return; }
    catch (e) { console.warn(e); }
  }
  // Nismo na Garmin-u (ili ubacivanje nije uspelo): otvori stranicu sa rekordima, ona ima dugme za učitavanje.
  const [postoji] = await chrome.tabs.query({ url: REZULTATI + '*' });
  if (postoji) chrome.tabs.update(postoji.id, { active: true });
  else chrome.tabs.create({ url: REZULTATI });
});

chrome.runtime.onMessage.addListener((m, sender, odgovori) => {
  if (m?.tip === 'ucitaj-iz-garmina') {
    ucitajIzGarmina().then(() => odgovori({ ok: true }), e => odgovori({ ok: false, greska: e.message }));
    return true;
  }
  if (m?.tip === 'otvori-rezultate') {
    (async () => {
      const [postoji] = await chrome.tabs.query({ url: REZULTATI + '*' });
      if (postoji) { await chrome.tabs.update(postoji.id, { active: true }); await javi({ tip: 'gotovo' }); }
      else chrome.tabs.create({ url: REZULTATI, index: (sender.tab?.index ?? 0) + 1 });
    })();
  }
});

self.ucitajIzGarmina = ucitajIzGarmina; // za testove
self.ubaciUcitavanje = ubaciUcitavanje;
