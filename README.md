# LAPFORM — Swim performance, decoded.

Pool swimming personal bests for every stroke (incl. IM) and distance (50–2000 m, incl. 750/1000/2000 and longest non-stop swim) from Garmin FIT / ZIP data, plus a Scale tab (manual smart-scale readings → Garmin weight FIT). Runs entirely in the browser (Garmin FIT SDK), nothing is uploaded. English + Serbian.

Live: https://markojovicin.github.io/rekordi-po-stilu/

_(Formerly „Rekordi po stilu”.)_

# Rekordi po stilu

Besplatna web aplikacija: prevuci Garmin izvoz (pun „Export Your Data” zip, „Export Original” zip ili .fit fajlove) i vidi svoje rekorde u plivanju u bazenu po stilu (slobodno, leđno, prsno, delfin, mešovito) i distanci (50–1500 m), posebno za svaku dužinu bazena.

**Sve se računa u browseru. Nema prijave, instalacije ni servera; fajl ne napušta tvoj uređaj.**

## Pravila
- Rekord = najbrži niz uzastopnih aktivnih dužina istog stila; pauza prekida niz; drill/mixed se ne računaju.
- Mešovito = delfin, leđno, prsno, slobodno, jednak broj dužina, tim redom.
- Broj dužina = distanca / dužina bazena; ako nije ceo broj, distanca se preskače.
- Sumnjiva dužina: kraća od 70% medijane tog stila u tom plivanju (ako ima manje od 4 dužine tog stila, medijana tog stila u svim plivanjima u bazenu iste dužine) ili brža od svetskog rekorda. Izuzetak (sprint): broj zaveslaja ≥80% medijane zaveslaja, nema predugačke susedne dužine, vreme ≥55% medijane i ≥70% medijane ostalih dužina istog niza između pauza (bar 2). Glavni rekord je bez nizova sa sumnjivim dužinama; rekord „po Garminu” (sa njima) prikazan je sivo.
- Dužina bazena: iz Garmin Connect-a (`summarizedActivities.json` u punom izvozu), inače iz FIT fajla; može se ručno ispraviti (pamti se u localStorage).
- Vreme dužine zaokruženo na stotinke; rekord je zbir.
- Editor dužina: spoji (lažni okret), podeli (propušten okret), promeni vreme/stil; ispravke u localStorage (`rekordi-po-stilu:ispravke-duzina`), rekordi se preračunavaju.

## Razvoj
`index.html` (stranica), `src/core.js` (logika), `src/worker.js` (čitanje zip/FIT u Web Workeru), `src/main.js` (prikaz).
```
npm install
npm run build   # pravi app.js i worker.js
```
FIT se čita zvaničnim [Garmin FIT JavaScript SDK](https://www.npmjs.com/package/@garmin/fitsdk) (`@garmin/fitsdk`), zip sa [zip.js](https://github.com/gildas-lormeau/zip.js).

## Licence
Kod ove aplikacije: MIT (vidi `LICENSE`). `worker.js` sadrži Garmin FIT SDK, koji je pod Garminovom [FIT Protocol License](https://developer.garmin.com/fit/download/); zip.js je pod BSD-3-Clause licencom.

## Chrome ekstenzija
`extension/` – ista aplikacija kao Chrome ekstenzija koja plivanja čita direktno iz Garmin Connect-a dok si prijavljen (bez izvoza).
Klik na ikonicu na connect.garmin.com: ekstenzija koristi postojeću sesiju (kolačići + `connect-csrf-token`), čita listu aktivnosti (`/gc-api/activitylist-service/...`, rezerva `/proxy/...`), preuzima originalne FIT fajlove plivanja u bazenu (`/download-service/files/activity/{id}`), pamti ih lokalno (sledeći put samo nova) i otvara stranicu sa rekordima. Dužina bazena iz Connect liste. Podaci idu samo između browsera i Garmin-a.
- Izvor: `src/garmin.js`, `extension/src/` (manifest, background, ikone). Gotov paket: `extension/rekordi-po-stilu-ekstenzija.zip` (`npm run build`).
- Probna instalacija: raspakuj zip, `chrome://extensions` › uključi Developer mode › Load unpacked › izaberi raspakovani folder.
- Garmin web API nije zvaničan i može da se promeni.
