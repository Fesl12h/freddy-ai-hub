# FREDDY AI HUB

Persönliche KI-Entwicklungszentrale: Du beschreibst ein Projekt, sechs Agenten planen, programmieren, prüfen, korrigieren und speichern es. Bedienung komplett am iPhone, nur kostenlose KI-Modelle.

**Einrichten am iPhone:** [docs/EINRICHTUNG.md](docs/EINRICHTUNG.md) · **Technik und Entscheidungen:** [docs/ARCHITEKTUR.md](docs/ARCHITEKTUR.md)

## Was es kann
- Zehn Phasen vom Auftrag bis zum Abschluss, mit Wiederaufnahme nach Unterbrechungen
- Model Router über Gemini, Groq, OpenRouter und Workers AI mit Ausweichen bei Limits
- Kostenwächter: Nicht nachweislich kostenlose Modelle werden nie aufgerufen
- Echte Prüfungen: Syntaxbaum, Importe, Dateiverweise, Start im Cloud-Browser und auf deinem iPhone, OSV-Schwachstellendatenbank
- Freigabe nötig für Veröffentlichen, Löschen und GitHub-Zugriff

## Was es bewusst nicht kann
- Es baut **statische Web-Apps** (HTML, CSS, JavaScript). Native iOS-Apps, eigene Server oder npm-Builds brauchen Rechenzeit, die es dauerhaft kostenlos nicht gibt.
- Es erzeugt keine Fotos. Grafiken entstehen als SVG, CSS oder Canvas; eigene Bilder kannst du hochladen.
- Tempo und Umfang hängen an den Gratis-Limits. Ein Projekt braucht etwa 8 bis 20 KI-Aufrufe.
- Gemini meldet kein Restkontingent. Das steht dann auch so in der App.

## Befehle (nur für Entwicklung, am iPhone nicht nötig)
`npm run check` prüft Typen, Tests und Build. `node tests/serve.ts` startet den Hub mit nachgestellten Anbietern auf Port 4000 (vorher `npm run build`). `node tests/live.ts` prüft die Modellregeln gegen die echte OpenRouter-Liste.
