// Zentrale KI für alle Nutzer: Adresse des eigenen Cloudflare Workers (siehe cloudflare/README.md).
// Der Worker hält den Groq-Schlüssel geheim. Leer = keine zentrale KI (dann nur mit eigenem Schlüssel in den Optionen).
// Beispiel: 'https://judo-timer-ki.DEIN-NAME.workers.dev'
export const AI_PROXY = 'https://judo-timer-ki.stretching-reminder-worker.workers.dev';
