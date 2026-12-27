# Architektur

```
iPhone (PWA, React)
   │ /api (Sitzung nötig)            /p/<Token>/ (Vorschau, abgeschottet)
Cloudflare Worker ── D1: Projekte, Aufgaben, Dateien, Gedächtnis, Prüfungen, Verbrauch
   │ kick()
Durable Object „Conductor“ = Taktgeber: ein Alarm, eine Aufgabe, nächster Alarm
   ├─ Agent (Prompt, Rechte) ─ Model Router ─ Kostenwächter ─ Gemini | Groq | OpenRouter | Workers AI
   ├─ Prüfungen: Syntaxbaum · Browser Run · OSV · KI-Durchsicht mit Belegpflicht
   └─ GitHub: Speicher (privat) · Pages (öffentlich, nur nach Freigabe)
Cron alle 10 Minuten: weckt den Taktgeber, räumt auf
```

## Ordner
| Ordner | Inhalt |
|---|---|
| `src/` | Oberfläche: `views/` je Bereich, `ui/` Bausteine und Symbole |
| `worker/api.ts`, `auth.ts` | Schnittstelle, Anmeldung, Rate Limits |
| `worker/providers/` | Ein Adapter je Anbieter, einheitliche Fehlerarten |
| `worker/router/` | `catalog` (Modelle laden), `select` (bewerten, Kostenwächter), `run` (aufrufen, ausweichen, zählen) |
| `worker/agents/` | Rollen, Schreibrechte, Prompts, Auswertung der Antworten |
| `worker/engine/` | `conductor` (Takt), `tick` (eine Aufgabe), `steps` (was je Aufgabe passiert) |
| `worker/qa/` | Codeprüfung, Sicherheitsprüfung, Browser-Test |
| `migrations/` | Datenbankschema. Der Worker wendet es selbst an. |
| `tests/` | Einheitstests und Ende-zu-Ende-Tests in echtem workerd mit echter D1 |

## Ablauf
`analyze → plan → game_design? → ui_design → code (1–5) → test → audit → save → finish → publish? → verify_publish`
Bei Fehlern: `test/audit → fix → test`, höchstens 3 Runden (einstellbar), dann entscheidest du.

## Model Router
1. Ausgeschlossen wird: nicht kostenlos, Gratis-Tarif nicht bestätigt, gesperrt bis Zeitpunkt X, Antwort passt nicht in Kontext oder Token-Limit.
2. Rangfolge: Qualität ×10, Zuverlässigkeit der letzten Aufrufe ×15, Tempo ×1,5, Restkontingent ×8, dazu Anbieter-Reihenfolge der Aufgabenart.
3. Höchstens 4 Modelle je Versuch, höchstens 3 Versuche je Aufgabe. Limit erreicht heißt warten, nicht Fehlversuch.

Modellnamen stehen nirgends fest. Die Namen kommen aus den APIs; Regeln (Einstellungen > Modellregeln) bewerten Namensfamilien.

## Entscheidungen
| Entscheidung | Grund |
|---|---|
| Durable Object mit Alarm statt Cloudflare Queues | Genau eine Instanz verhindert Doppelarbeit, Wartezeiten bis zum nächsten Kontingent sind direkt planbar, keine zusätzliche Einrichtung. Queues halten Nachrichten im Gratis-Tarif nur 24 Stunden. |
| Worker mit statischen Dateien statt Cloudflare Pages | Ein Projekt statt zwei, gleiche Herkunft für Oberfläche und API. Der „Deploy to Cloudflare“-Knopf unterstützt nur Workers. |
| Erzeugte Projekte ohne Build-Schritt | Läuft und prüft sich ohne Build-Server, also dauerhaft kostenlos. |
| Ein fester Projektspeicher auf GitHub mit Ordnern | Der Token braucht nur „Contents“ für ein oder zwei Repositories, kein Recht, Repositories anzulegen. |
| Vorschau mit CSP `sandbox` ohne `allow-same-origin` | Erzeugter Code kommt nicht an Login-Cookie oder API. |
| KI-Funde brauchen ein wörtliches Zitat | Nicht belegbare Funde blockieren nichts und kosten keine Korrekturrunde. |
| Passwort als Cloudflare-Secret, Sitzung per HMAC | Kein Hash in der Datenbank. Passwort ändern meldet alle Geräte ab. |

## Gratis-Grenzen (geprüft am 27.12.2026)
| Dienst | Grenze | Umgang |
|---|---|---|
| Workers Free | 100.000 Anfragen/Tag, 10 ms CPU, 50 externe Anfragen je Aufruf | Oberfläche läuft ohne Worker, Schweres im Durable Object |
| D1 Free | 500 MB je Datenbank, 2 MB je Zeile | Dateien bis etwa 1,3 MB, Verlauf nach 60 Tagen gelöscht |
| Workers AI | 10.000 Neuronen/Tag | Budget 9.000, geschätzt aus der Preisliste |
| Browser Run | 10 Minuten/Tag | Nur wenn die Codeprüfung bestanden ist, sonst Gerätetest |
| OpenRouter | 50 Gratis-Anfragen/Tag | Wert kommt per API, `max_price` 0 bei jeder Anfrage |
| Groq, Gemini | je Modell verschieden | Groq aus Antwort-Headern, Gemini aus Fehlermeldungen |

Der Hub kann nicht auslesen, ob bei Google, Groq oder Cloudflare eine Abrechnung aktiv ist. Darum fragt er dich einmal je Anbieter und sperrt ihn bis dahin.
