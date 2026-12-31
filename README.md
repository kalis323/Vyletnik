# 🗺️ Výletník V3 — Plánovač výletů autem (Mapy.com, Google Maps, Apple Mapy & Sygic)

Webový plánovač tras a výletů autem zaměřený na přesné řízení **povolených typů silnic** (inspirováno MapFactor Navigator), **dlouhé cesty do Alp** s přestávkami na kávu, **parkoviště v cíli**, **čerpací stanice po trase** a snadný přenos naplánované trasy do **Mapy.com** a **Sygic GPS Navigation**.

Aplikace běží kompletně v prohlížeči bez nutnosti registrace a bez placených API klíčů.

---

## ✨ Hlavní funkce (V3)

### 🚗 Výpočet trasy & Povolené typy silnic
- **4 režimy výpočtu trasy:**
  - **⚡ Nejrychlejší** — optimální čas po tvých povolených silnicích
  - **📏 Nejkratší** — nejkratší vzdálenost po tvých povolených silnicích
  - **🌱 Ekonomy** — vyvážená, úsporná trasa s nižší spotřebou
  - **🏔️ Alpy** — režim pro dlouhé dálniční přesuny (cca 500 km+)
- **Povolené typy silnic (9 tříd):** samostatné přepínání *Povoleno / Zakázáno* pro **Dálnice**, **Silnice 1. třídy**, **Silnice 2. třídy**, **Okresní silnice**, **Silnice 3. třídy**, **Ulice hlavní**, **Ulice**, **Malé lokální silnice** a **Cesty a stezky** *(nastavení se automaticky ukládá v prohlížeči)*.
- **Další omezení:** mýto a dálniční známky, nezpevněné povrchy, trajekty, tunely, mosty, překročení státních hranic + možnost naklikat **zakázané oblasti přímo na mapě** (např. uzavírky, kolony).
- **Přehled tříd silnic na trase:** ukáže přesný rozpis ujetých kilometrů podle tříd silnic (1. třída, 2. třída, okresní…).

### 🅿️ Parkoviště v cíli
- Vyhledá veřejná parkoviště v okruhu **500 m / 1 km / 2 km** od cíle (odfiltruje soukromá a rezidentní stání).
- Filtr **Jen zdarma**, informace o typu (*Venkovní / Parkovací dům / Podzemní / U silnice*), kapacitě a povrchu.
- Tlačítko **`🎯 Cíl sem`** jedním klikem přepne cíl trasy (včetně exportu do Mapy.com i Sygic GPX) přímo na vybrané parkoviště.

### ⛽ Čerpací stanice po trase (ve stylu Sygic)
- Řadí čerpací stanice **přesně podle kilometru jízdy od startu** s uvedením odstupu od silnice (*přímo u trasy* / v metrech).
- Filtry paliv a provozu: **Vše**, **Benzín**, **Nafta**, **LPG**, **AdBlue**, **24/7**.
- Tlačítko **`+ Přidat na trasu`** vloží stanici přesně do správného úseku mezi tvými zastávkami.

### ☕ Přestávky po trase (Alpy & dlouhé cesty)
- Vyhledávání zastávek na kávu: **McDonald's / McCafé**, **dálniční odpočívadla (Raststation / Autogrill)** i **kavárny** podél celé trasy (ČR, Rakousko, Německo, Itálie, Švýcarsko).
- Volba intervalu (**150 / 200 / 250 km**), výpočet kilometru i odhadovaného času jízdy od startu, štítky *Drive-Thru / McCafé / 24/7*.
- Tlačítko **`✨ Přidat doporučené přestávky`** vloží nejlepší zastávky na kávu jedním kliknutím v přesném pořadí do trasy.

### 📲 Přenos do navigací (Mapy.com, Google Maps, Apple Mapy & Sygic)
- **Mapy.com:** přímý odkaz (`mapy.com/fnc/v1/route`) + **QR kód** pro okamžité naskenování telefonem. Automatické vkládání tvarovacích průjezdních bodů zajistí, že Mapy.com dodrží naplánovanou trasu mimo zakázané silnice.
- **Google Maps:** přímý odkaz (`google.com/maps/dir`) až s **9 průjezdními body** + **QR kód** pro otevření celé trasy v mobilu.
- **Apple Mapy:** přímý odkaz (`maps.apple.com/directions`) až s **13 průjezdními body** + **QR kód** pro iPhone, Mac a CarPlay.
- **Sygic GPS Navigation:** čistý **export dat GPX 1.1** (zastávky `<wpt>`, průjezdní trasa `<rte>`, přesná stopa s výškou `<trk>`) — stačí poslat `.gpx` do mobilu a otevřít v aplikaci Sygic.
- *ℹ️ Proč tu není Waze?* Aplikace Waze nepodporuje import naplánované trasy (ani GPX, ani více průjezdních bodů v odkazu) — vždy přijme jen jeden cílový bod a trasu si přepočítá po svém.

### ⛰️ Další výletní výbava
- Interaktivní **výškový profil** s propojením na mapu, **kalkulačka ceny paliva**, **tipy na výlet po trase** (hrady, zámky, rozhledny, vyhlídky), jednoklikové přidání **cesty zpět**, přetahování bodů na mapě, ukládání vlastních výletů a volitelný vlastní API klíč pro podkladové mapy Mapy.com.

---

## 🧪 Informace pro betatestery

Díky za vyzkoušení **Výletníku V3**! Budu moc rád za zpětnou vazbu hlavně k těmto bodům:
1. **Povolené typy silnic:** odpovídá vypočítaná trasa tomu, co jsi zakázal/povolil?
2. **Dlouhé trasy (např. Alpy 400–600 km):** jak fungují přestávky v McDonald's / na odpočívadlech?
3. **Parkoviště v cíli & čerpací stanice po trase:** jsou výsledky praktické a přehledné?
4. **Sygic & Mapy.com:** jak proběhl import `.gpx` do Sygic (Android / iOS) a otevření trasy přes QR kód v Mapy.com?
5. **Ovládání na mobilu vs. PC:** co kde překáží nebo chybí?

---

## 🚀 Spuštění a nasazení

### GitHub Pages (doporučeno)
1. Nahraj obsah složky `web-export/` (`index.html`, `styles.css`, `app.js`, `routing.js`, `export.js`, `brouter-profile.js`, `README.md`) do kořene repozitáře.
2. V repozitáři přejdi do **Settings → Pages → Branch: `main` (`/ (root)`) → Save**.

### Lokální spuštění (Windows)
- Spusť `spustit.bat` (vyžaduje Node.js) a otevře se `http://127.0.0.1:3456`.

---

## 🌐 Použité otevřené služby a data
- Mapová data: **OpenStreetMap**, **OpenTopoMap**, **Esri World Imagery**
- Routování: **BRouter** (přesné řízení typů silnic) & **Valhalla** (rychlé dlouhé přesuny a výškový profil)
- Vyhledávání adres: **Photon (Komoot)**
- Parkoviště, čerpací stanice, McDonald's a POI: **Overpass API**
- Mapová knihovna: **Leaflet**
