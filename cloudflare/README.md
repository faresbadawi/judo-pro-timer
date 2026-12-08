# Zentrale KI für alle (Cloudflare Worker)

Damit jeder die Spracheingabe mit KI nutzen kann, ohne einen eigenen Schlüssel einzutragen, läuft ein kleiner, kostenloser Cloudflare Worker als Vermittler. Er hält den Groq-Schlüssel geheim – im öffentlichen Code der App steht er nie.

## Einrichten (einmalig, ca. 10 Minuten, alles im Browser)

1. Auf **dash.cloudflare.com** ein kostenloses Konto anlegen.
2. Links **Workers & Pages** (bzw. *Compute → Workers*) → **Create** → **Create Worker** (Vorlage „Hello World“).
3. Name: `judo-timer-ki` → **Deploy**.
4. **Edit code**: den ganzen Inhalt löschen, den Inhalt von `cloudflare/groq-proxy.js` hineinkopieren → **Deploy**.
5. Zurück zum Worker → **Settings** → **Variables and Secrets** → **Add**:
   - Typ: **Secret**, Name: `GROQ_API_KEY`, Wert: dein Groq-Schlüssel (`gsk_…`) → **Deploy**.
6. Die Adresse des Workers kopieren (steht oben, z. B. `https://judo-timer-ki.DEIN-NAME.workers.dev`).
7. In der App `js/config.js` öffnen und dort eintragen:
   ```js
   export const AI_PROXY = 'https://judo-timer-ki.DEIN-NAME.workers.dev';
   ```
   Danach `node tools/update-sw.mjs` ausführen und veröffentlichen.

## Schutz

- Nur Anfragen von `https://faresbadawi.github.io` (und `localhost:8000` zum Testen) werden angenommen. Andere Adressen: unter *Variables* eine Variable `ALLOWED_ORIGINS` anlegen (mit Komma getrennt).
- Nur Spracherkennung und kurze JSON-Antworten; feste Modelle, Größengrenzen, höchstens 20 Anfragen pro Minute und Gerät.
- Ganz verhindern lässt sich Missbrauch nicht (die Adresse ist öffentlich). Schlimmstenfalls ist das kostenlose Groq-Limit erreicht – es entstehen **keine Kosten**, solange bei Groq keine Zahlungsmethode hinterlegt ist. Dann einfach einen neuen Groq-Schlüssel erzeugen und als Secret eintragen.
- Kostenlose Grenzen: Cloudflare 100 000 Anfragen pro Tag; Groq je nach Modell einige tausend Anfragen pro Tag.
