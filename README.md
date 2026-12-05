# Rekordi po stilu

Besplatna web aplikacija: prevuci Garmin izvoz (pun „Export Your Data” zip, „Export Original” zip ili .fit fajlove) i vidi svoje rekorde u plivanju u bazenu po stilu (slobodno, leđno, prsno, delfin, mešovito) i distanci (50–1500 m), posebno za svaku dužinu bazena.

**Sve se računa u browseru. Nema prijave, instalacije ni servera; fajl ne napušta tvoj uređaj.**

## Pravila
- Rekord = najbrži niz uzastopnih aktivnih dužina istog stila; pauza prekida niz; drill/mixed se ne računaju.
- Mešovito = delfin, leđno, prsno, slobodno, jednak broj dužina, tim redom.
- Broj dužina = distanca / dužina bazena; ako nije ceo broj, distanca se preskače.
- Sumnjiva dužina: kraća od 70% medijane tog stila u tom plivanju (ako ima manje od 4 dužine tog stila, medijana tog stila u svim plivanjima u bazenu iste dužine) ili brža od svetskog rekorda. Glavni rekord je bez nizova sa sumnjivim dužinama; rekord „po Garminu” (sa njima) prikazan je sivo.
- Dužina bazena: iz Garmin Connect-a (`summarizedActivities.json` u punom izvozu), inače iz FIT fajla; može se ručno ispraviti (pamti se u localStorage).
- Vreme dužine zaokruženo na stotinke; rekord je zbir.

## Razvoj
`index.html` (stranica), `src/core.js` (logika), `src/worker.js` (čitanje zip/FIT u Web Workeru), `src/main.js` (prikaz).
```
npm install
npm run build   # pravi app.js i worker.js
```
FIT se čita zvaničnim [Garmin FIT JavaScript SDK](https://www.npmjs.com/package/@garmin/fitsdk) (`@garmin/fitsdk`), zip sa [zip.js](https://github.com/gildas-lormeau/zip.js).

## Licence
Kod ove aplikacije: MIT (vidi `LICENSE`). `worker.js` sadrži Garmin FIT SDK, koji je pod Garminovom [FIT Protocol License](https://developer.garmin.com/fit/download/); zip.js je pod BSD-3-Clause licencom.
