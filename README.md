# 🚐 CamperPark – Rangiertrainer für den Bürstner Delphin T660

[![Deploy to GitHub Pages](https://github.com/GuidoGrogger/camperpark/actions/workflows/deploy-pages.yml/badge.svg)](https://github.com/GuidoGrogger/camperpark/actions/workflows/deploy-pages.yml)
[![Lizenz: MIT](https://img.shields.io/badge/Lizenz-MIT-green.svg)](LICENSE)

**Maßstabsgetreues Rangiertraining im Browser** – mit den exakten Maßen des
Bürstner Delphin T660 (6,95 × 2,32 × 2,95 m, Radstand 3,80 m). Einparken,
rückwärts rangieren, enge Hofeinfahrten: erst üben, dann fahren.

### ▶️ [Live ausprobieren](https://guidogrogger.github.io/camperpark/)

Läuft ohne Installation als Progressive Web App auf Android/Chrome,
iOS/Safari, Desktop – und in VR auf der Meta Quest.

## ✨ Features

- **🚐 Realistisches Fahrverhalten** – Einspur-Kinematik mit echtem Radstand
  und Wendekreis; vier Ansichten: Cockpit (mit Außenspiegeln als
  Bild-in-Bild), Verfolger, Draufsicht, freier Orbit.
- **🧭 Ideallinien-Planer** – Hybrid-A* mit Reeds-Shepp-Kurven im Web Worker
  findet kollisionsfreie Rangierwege inkl. Gangwechseln; auf Wunsch fährt der
  Camper die Linie automatisch ab.
- **📏 Metrische Hindernisse mit Höhe** – Schranken, Äste, Dachvorsprünge:
  Hindernisse blockieren nur, wenn sie den Bereich zwischen Bodenfreiheit
  und Fahrzeughöhe schneiden. Ein Ast auf 2,60 m ist ein Problem, eine
  Bordsteinkante nicht.
- **📢 Einparkhilfe** – Abstandswarnung mit Piepton und Vibration,
  Kontaktprotokoll für die Auswertung danach.
- **🥽 VR-Modus (Meta Quest)** – im Camper sitzen und fahren, aussteigen und
  die Situation von außen begutachten; komfortable Fortbewegung ohne Motion
  Sickness (Schritt-Teleport + Snap-Turn).
- **🥽 Raum-Scan (Meta Quest)** – baut aus den Space-Setup-Daten der Quest
  (WebXR Plane-/Mesh-Detection) eine metrische Übungsszene der echten
  Umgebung – ganz ohne Kamerabild-Zugriff.
- **📴 Offline & privat** – PWA mit Service Worker; alle Daten (Szenen,
  Profile, Protokolle) bleiben lokal im Gerät (IndexedDB), kein Upload.
- **🔧 Anpassbar** – Fahrzeugprofil (Maße, Radstand, Lenkeinschlag) im Menü
  editierbar; funktioniert also auch für andere Wohnmobile.

## 🎮 Bedienung

| Aktion | Touch / Maus | Tastatur | Quest-Controller |
|---|---|---|---|
| Fahren | Pedale ▲/▼ halten | Pfeiltasten | rechter Stick |
| Lenken | Schieber links | ←/→ | linker Stick |
| Anhalten | Pedal loslassen | Leertaste | Stick loslassen |
| Ansicht wechseln | Buttons oben | `v` | – |
| Aus-/Einsteigen | – | – | A/X-Taste |
| Sitzhöhe kalibrieren | – | – | B/Y-Taste |

- **🎯 Ziel:** in der Draufsicht tippen (Position) und ziehen (Richtung); ein
  Geist-Camper zeigt die Zielpose. **🧭 Ideallinie** berechnet den Weg
  (grün = vorwärts, amber = rückwärts, Kegel = Gangwechsel), **▶ Abfahren**
  fährt ihn automatisch.
- **✏️ Hindernis:** in der Draufsicht Rechteck ziehen, Höhe/Unterkante
  eingeben; Tippen auf ein Hindernis löscht es.
- **🥽 Raum scannen (Menü):** XR-Session starten, umschauen bis Umrisse
  erscheinen, Trigger beendet den Scan – daraus entsteht eine gespeicherte
  metrische Szene.
- **☰ Menü:** Szenen speichern/laden, Fahrzeugprofil, Scan-Fähigkeiten,
  Kontaktprotokoll, Datenschutz.

## 🛠️ Entwicklung

```bash
npm install
npm run dev            # Dev-Server (auch im LAN erreichbar, fürs Handy)
npm run dev:https      # HTTPS (selbstsigniert) – nötig für VR/Scan im LAN
npm run build          # Typprüfung + Produktions-Build nach dist/
npm run preview        # Produktions-Build lokal testen
npm run test:planner   # Selbsttest: Reeds-Shepp, Hybrid-A*, Scan-Konvertierung
npm run gen:textures   # Kachelbare Boden-/Wand-Texturen neu generieren
```

Die Texturen (Asphalt, Wiese, Beton) in `public/textures/` sind prozedural
generiert – deterministisch und nahtlos kachelbar, siehe
[`scripts/generate-textures.mjs`](scripts/generate-textures.mjs). Sie sind
eingecheckt; das Script muss nur nach Rezept-Änderungen erneut laufen.

Fürs Handy/die Quest im lokalen Netz: Dev-Server starten und die angezeigte
Netzwerk-URL im Gerät öffnen. WebXR verlangt HTTPS – entweder die
`dev:https`-Variante (Zertifikatswarnung einmalig bestätigen) oder einfach
die [veröffentlichte Version](https://guidogrogger.github.io/camperpark/)
nutzen.

**Hinweis Quest-Browser:** Am zuverlässigsten läuft der Raum-Scan im
**Meta Quest Browser** (Plane- + Mesh-Detection). **Wolvic** eignet sich gut
für den VR-Fahrmodus, die Mesh-Erkennung ist dort ggf. noch nicht verfügbar.

## 🏗️ Architektur

Kein Framework, kein Backend – TypeScript, [three.js](https://threejs.org/)
und Vite. Der Planer läuft im Web Worker, damit die Fahrschleife flüssig
bleibt.

```
src/
  types.ts               Datenmodelle (VehicleProfile, Scene, PlanResult, …)
  vehicle.ts             T660-Profil, Einspurmodell, Fahrzustand
  occupancy.ts           Belegungsraster + Höhenkarte, Distanzfeld, Kollision
  scenes.ts              Preset-Szenen (Parklücke, Hofeinfahrt, Stellplatz)
  planner/
    reedsShepp.ts        Reeds-Shepp-Kurven (numerisch selbstvalidierend)
    hybridAStar.ts       Hybrid-A* mit RS-Heuristik + Dijkstra-Heuristik
    worker.ts            Planer im Web Worker
    selftest.ts          Node-Selbsttest (npm run test:planner)
  render/
    camper.ts            Parametrisches T660-Modell inkl. Cockpit-Innenraum
    world.ts             three.js-Szene, Hindernisse, Ideallinie
    cameras.ts           Cockpit / Verfolger / Draufsicht / freie Ansicht
    mirrors.ts           Außenspiegel (Render-Targets + Bild-in-Bild)
  vr.ts                  VR-Modus Quest: Fahrersitz, freies Gehen, Controller
  capture/
    xrScan.ts            Umgebungs-Scan (WebXR Plane/Mesh → metrische Szene)
    capabilities.ts      Feature-Check (WebXR/WebGPU)
  audio.ts               Einparkhilfe-Piepser + Vibration
  store.ts               IndexedDB (Szenen, Profile)
  main.ts                App: Fahrschleife, Modi, UI-Verdrahtung
```

Die Kollisionsprüfung ist zweistufig (Distanzfeld-Schnelltest, exakter
Rechtecktest) und höhenbewusst: Hindernisse blockieren nur, wenn sie den
Bereich zwischen 8 cm Bodenfreiheit und der Fahrzeughöhe schneiden.

## 🚀 Deployment

Die App ist rein statisch. Der Workflow
[`deploy-pages.yml`](.github/workflows/deploy-pages.yml) baut bei jedem Push
auf `main` und veröffentlicht `dist/` auf GitHub Pages. Der Build nutzt
relative Pfade (`base: './'`) und läuft daher auch unter einem Unterpfad wie
`https://<user>.github.io/<repo>/`. GitHub Pages liefert echtes HTTPS –
VR und Raum-Scan auf der Quest funktionieren dort ohne Zertifikatswarnung.

## 🎮 Bonus: Bodo Bußgeld – Ordnungsamt-Simulator

Als kleines Extra liegt unter
[`/ordnungsamt/`](https://guidogrogger.github.io/camperpark/ordnungsamt/) ein
Mini-Browserspiel: Als fiktiver Ordnungsamts-Mitarbeiter **Bodo Bußgeld**
sorgst du im Park für Ordnung – kleine Verstöße werden ermahnt, bei groben
rufst du das Einsatz-Mobil. Die Regeln gelten für alle Parkbesucher:innen
gleichermaßen. Läuft mit Tastatur und Touch, komplett offline-fähig in einer
einzigen HTML-Datei ([`public/ordnungsamt/index.html`](public/ordnungsamt/index.html)).

## 🔒 Datenschutz

Alle Daten bleiben lokal (IndexedDB). Es findet kein Upload statt – auch der
Raum-Scan nutzt nur die schematischen Raumdaten der Quest, nie Kamerabilder.

## 📄 Lizenz

MIT – siehe [LICENSE](LICENSE).
