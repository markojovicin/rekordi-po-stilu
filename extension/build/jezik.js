// Jezik pre prvog crtanja, da ne trepne pogrešan jezik (spoljni fajl: ekstenzija ne dozvoljava inline skripte).
(function () { try {
  var j = localStorage.getItem('lapform:jezik') || (/^(sr|hr|bs|sh|me|cnr)\b/i.test(navigator.language || '') ? 'sr' : 'en');
  document.documentElement.dataset.jezik = j; document.documentElement.lang = j === 'sr' ? 'sr-Latn' : 'en';
} catch (e) {} })();
