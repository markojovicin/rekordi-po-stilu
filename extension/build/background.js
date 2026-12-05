// Klik na ikonicu: ako je otvoren Garmin Connect, učitaj plivanja; inače otvori stranicu sa rekordima/uputstvom.
const GARMIN = /^https:\/\/connect\.garmin\.com\//;
async function pokreni(tab) {
  if (!tab.url || !GARMIN.test(tab.url)) {
    chrome.tabs.create({ url: chrome.runtime.getURL('rezultati.html') });
    return;
  }
  const [{ result: csrf } = {}] = await chrome.scripting.executeScript({
    target: { tabId: tab.id }, world: 'MAIN',
    func: () => document.querySelector('meta[name="csrf-token"]')?.content || window.Garmin?.csrfToken ||
      localStorage.getItem('csrfToken') || sessionStorage.getItem('csrfToken') || null,
  });
  await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: t => { window.__rekordiCsrf = t; }, args: [csrf] });
  await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['garmin.js'] });
}
chrome.action.onClicked.addListener(pokreni);
self.pokreni = pokreni;
chrome.runtime.onMessage.addListener((m, sender) => {
  if (m?.tip === 'otvori-rezultate') chrome.tabs.create({ url: chrome.runtime.getURL('rezultati.html'), index: (sender.tab?.index ?? 0) + 1 });
});
