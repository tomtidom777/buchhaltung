# Buchhaltung

Einnahmen, Ausgaben und Rechnungen für krause.productions. Ein Benutzer, nutzbar am PC und Handy.

## Auf dem PC starten
`start.bat` doppelklicken, dann http://localhost:3100 öffnen. Benutzername und Passwort stehen in `.env`.
Die App läuft danach ohne Fenster im Hintergrund, bis der PC ausgeht. `start.bat` erneut starten bedeutet Neustart, `stop.bat` beendet sie. Meldungen stehen in `data/app.log`.

## Aufbau
- `server/`: Node.js und Express, SQLite über das eingebaute `node:sqlite`
- `server/lib/pdf.js`: Layout der Rechnungen
- `server/lib/ocr.js` und `scan.js`: Belege lesen und deuten (Tesseract, läuft lokal, kein fremder Dienst)
- `src/lib/scanner.ts`: Dokumenten-Scanner im Browser (Blatt finden, gerade ziehen, PDF), ohne fremden Dienst
- `shared/calc.js`: Summen, Nummern und Formate, gemeinsam für Server und Oberfläche
- `src/`: Oberfläche mit React und Tailwind
- `npm test`: spielt den ganzen Ablauf mit einem leeren Testordner durch
- `npm run dev`: Entwicklung mit automatischem Neuladen

Guthaben sind Einnahmen mit `credit_customer_id` (im Voraus bezahlt), `credit_amount` ist der Teil davon, der noch nicht geleistet ist. Abzüge für erledigte Arbeit stehen in `credit_uses` und bewegen kein Geld. Der Server lässt ein Guthaben nie unter null fallen.

Beträge werden als ganze Cent gespeichert. Abgeschlossene Rechnungen und ihre PDFs ändern sich nie mehr, sie können nur storniert werden. Stornierte Rechnungen lassen sich aus der Ansicht löschen, Nummer und PDF bleiben dabei in `data/` aufbewahrt.

## Daten und Backups
Alles liegt in `data/`: die Datenbank, Rechnungen und Belege (`files/`) und tägliche Kopien der Datenbank (`backups/`, die letzten 60).
Unter Einstellungen gibt es zusätzlich ein Komplett-Backup als ZIP. `data/` und `.env` gehören nicht auf GitHub.

**Wiederherstellen:** App beenden, in `data/` die Dateien `buchhaltung.db`, `buchhaltung.db-wal` und `buchhaltung.db-shm` beiseitelegen, dann den Ordner `data` aus dem ZIP an seine Stelle kopieren und neu starten.

## Auf den Server
1. Jeder Push auf `main` baut über GitHub Actions das Image `ghcr.io/tomtidom777/buchhaltung:latest`.
2. Auf dem Server `docker-compose.yml` und eine `.env` mit `ADMIN_USERNAME` und `ADMIN_PASSWORD` in einen eigenen Ordner legen, dann `docker compose up -d`.
3. Bei Strato eine Subdomain auf den Server zeigen lassen und im Nginx Proxy Manager auf `http://172.17.0.1:3100` weiterleiten, mit SSL-Zertifikat und „Force SSL“.
