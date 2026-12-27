# Einrichtung am iPhone

## 1. Kostenlose Schlüssel holen
Einer reicht zum Start, zwei sind besser.
- **Gemini:** https://aistudio.google.com/apikey. Keine Abrechnung aktivieren.
- **OpenRouter:** https://openrouter.ai/settings/keys. Kein Guthaben nötig.
- **Groq:** https://console.groq.com/keys. Gratis-Plan.

## 2. Cloudflare einrichten
Voraussetzung: Der Code liegt in einem **öffentlichen** GitHub-Repository. Es enthält keine Schlüssel. Öffne in Safari:

`https://deploy.workers.cloudflare.com/?url=https://github.com/Fesl12h/freddy-ai-hub`

1. Bei Cloudflare anmelden (kostenloser Tarif) und GitHub verbinden.
2. Cloudflare kopiert den Code in ein eigenes neues Repository. Wähle dafür „private“ und einen anderen Namen, etwa `freddy-hub-live`.
3. Datenbank: Vorschlag übernehmen.
4. `APP_PASSWORD`: eigenes Passwort, mindestens 12 Zeichen. `GEMINI_API_KEY`: dein Gemini-Schlüssel. OpenRouter und Groq kannst du später als Secrets `OPENROUTER_API_KEY` und `GROQ_API_KEY` ergänzen.
5. Bereitstellen und warten. Danach öffnest du die Adresse mit `workers.dev`.

Das öffentliche Ausgangs-Repository kannst du anschließend auf privat stellen.

## 3. Hub starten
1. Anmelden. Safari: Teilen > Zum Home-Bildschirm.
2. Mehr > Modellverwaltung: Gratis-Tarif je Anbieter bestätigen, dann „Modelle neu laden“.
3. Plus-Knopf: erstes Projekt. Nimm zum Test etwas Kleines.

## 4. Optional: in GitHub speichern und veröffentlichen
1. Zwei Repositories anlegen, jeweils mit README: `freddy-projekte` (privat) und `freddy-live` (öffentlich).
2. In `freddy-live`: Settings > Pages > Deploy from a branch > `main`.
3. https://github.com/settings/personal-access-tokens/new: Zugriff nur auf diese zwei Repositories, Recht „Contents: Read and write“.
4. Cloudflare: Workers & Pages > dein Hub > Settings > Variables and Secrets: `GITHUB_TOKEN` als Secret anlegen.
5. Im Hub: Einstellungen > GitHub: beide Namen eintragen, prüfen, freigeben.

## Wenn etwas hakt
- **Deploy meldet einen Datenbank-Fehler:** Im Cloudflare-Dashboard unter D1 eine Datenbank anlegen, ihre ID kopieren und in `wrangler.jsonc` im neuen Repository bei `database_id` einsetzen. Der nächste Deploy startet von selbst.
- **„Kein Schlüssel“ trotz Eintrag:** Name des Secrets genau vergleichen, dann „Modelle neu laden“.
- **Projekt wartet:** Die Gratis-Limits sind erreicht. Es geht von selbst weiter, die Uhrzeit steht im Projekt.
