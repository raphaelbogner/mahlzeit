# Umzug von mahlzeit.mayemedia.at ins Agentur-Hosting

**Warum:** Im alten Hosting-Plan laufen alle Websites unter demselben Benutzer, auch BusinessHub und FamilyHub.
Eine Lücke in Mahlzeit könnte dort deren Zugangsdaten lesen. Im Agentur-Hosting sieht jede Website nur sich selbst
(gemessen am 01.01.2027).

**Was anders ist:** Sicherheits-Header wirken dort nur aus PHP, nicht aus der `.htaccess`. Deshalb gibt es einen
zweiten Bauweg: `deploy/build-agentur.sh` erzeugt `deploy/output-agentur/`. `index.php` liefert die Seiten aus und reicht
`/api/` und `/admin/api/` an den unveränderten PHP-Code in `_server/` weiter. Der alte Bauweg bleibt, bis der Umzug fertig ist.

```mermaid
flowchart LR
  B[Browser] --> I[index.php<br/>Header, https, Karte]
  I -->|Seiten, Service Worker| K[_inhalt/]
  I -->|/api/, /admin/api/| S[_server/]
  B -->|/assets/, /w/assets/| A[direkt vom Server]
  S --> D[(MySQL)]
  C[Cron jede Minute] --> S
  S -.liest.-> G[config.php<br/>neben public_html]
```

## Vorher, ohne Ausfall

Zuerst die neue `sw.js` auf die **alte** Website laden (`client/public/sw.js` → `public_html/w/sw.js`), am besten ein paar Tage vorher.
Die bisherige merkt sich auch Fehlerseiten: Wer die App während der Auszeit öffnet, sähe sie ohne Verbindung wieder.

1. **Website anlegen** (dieselbe PHP-Version wie die alte) und in hPanel → Website → Einstellungen **„.htaccess support“ einschalten**.
   Ohne ihn lädt der Service Worker nicht (`/w/sw.js` liefert 404), also keine Push-Nachrichten.
2. **Datenbank anlegen** (hPanel → Datenbanken). Name, Benutzer und Passwort nur in `config.php` eintragen.
3. **`config.php` kopieren:** die Datei vom alten Server nehmen und **nur die vier Werte unter `db` ändern**
   (`host` ist `localhost`). `push` muss Zeichen für Zeichen gleich bleiben: Mit anderen VAPID-Schlüsseln bekommt
   niemand mehr Nachrichten, bis er sie neu einschaltet. `admin_session_name` bleibt auch.
   Ablage **neben** `public_html`, also `websites/<UID>/config.php`.
4. **Bauen und hochladen:** `deploy/build-agentur.sh`, dann den Inhalt von `deploy/output-agentur/` nach `public_html`, in dieser
   Reihenfolge: `assets/` und `w/`, `_server/`, `_inhalt/`, zuletzt `index.php` und `.htaccess`. So verweist nie eine Seite auf ein Skript, das noch fehlt.
5. **Probe mit echten Daten:** Abzug der alten Datenbank importieren (phpMyAdmin → Exportieren/Importieren). **Sofort danach,
   bevor jemand die Vorschau öffnet,** in der neuen Datenbank ausführen:

   ```sql
   DELETE FROM push_outbox;
   DELETE FROM push_subscriptions;
   ```

   Sonst verschickt schon das Öffnen eines Workspace echte Nachrichten: Es schließt fällige Bestellungen und meldet das allen.
   Der endgültige Import beim Umzug bringt die Abos zurück. Dann
   `node deploy/agentur/pruefen.mjs https://<vorschau>.hostingersite.com` laufen lassen. Im Admin anmelden, einen Workspace öffnen und
   eine Testbestellung anlegen. Den Link der Vorschau nicht weitergeben: Was dort bestellt wird, geht beim Umzug verloren.
   Den Cron hier noch **nicht** einschalten, sonst verschickt er Erinnerungen doppelt.

`server/schema.sql` nicht für den Umzug nehmen: Es enthält die Spalten aus `server/migrations/` nicht.

## Der Umzug (etwa 15 Minuten, abends oder am Wochenende)

1. **Alten Cron löschen** (hPanel alter Plan → Cron-Jobs → `push_tick.php`).
2. **Alte Website anhalten**, damit keine Bestellung verloren geht: In ihrer `.htaccess` direkt unter
   `RewriteEngine On` diese zwei Zeilen einfügen. Jeder Aufruf bekommt dann 503.

   ```apache
   RewriteCond %{ENV:REDIRECT_STATUS} ^$
   RewriteRule ^ - [R=503,L]
   ```

   Prüfen, bevor es weitergeht: `curl -sI "https://mahlzeit.mayemedia.at/api/sessions?t=1"` zeigt 503.
3. **Frischer Abzug** der alten Datenbank. In der neuen alle Tabellen der Probe löschen, dann importieren.
4. **Zählen:** In beiden Datenbanken `SELECT COUNT(*)` für `workspaces`, `sessions`, `items`, `restaurants`, `dishes`,
   `push_subscriptions`. Die Zahlen müssen gleich sein.
5. **Domain umhängen:** alte Website auf eine vorläufige Domain, dann `mahlzeit.mayemedia.at` mit der neuen verbinden.
   Wer noch die alte Adresse im Zwischenspeicher hat, sieht so lange 503, schreibt aber nichts in die alte Datenbank.
6. **Zertifikat abwarten**, dann `node deploy/agentur/pruefen.mjs`. Alles muss „ok“ sein.
7. **Neuen Cron anlegen**, jede Minute, ohne Umleitung mit `>` (das lässt der Agentur-Plan nicht zu):
   `php <Pfad zu public_html>/_server/cron/push_tick.php`
   Nach zwei Minuten in hPanel die Ausgabe des Cron-Jobs ansehen. Sie muss `deadline-warnings=…` enthalten. Die Testnachricht
   im nächsten Schritt prüft den Cron **nicht**, ein falscher Pfad fiele erst auf, wenn Erinnerungen ausbleiben.
8. **Testnachricht** am eigenen Handy: Profil → Benachrichtigungen → Testnachricht senden. Kommt sie an, stimmen die Schlüssel.

Auf den Handys ist nichts zu tun: Adresse, gespeicherte Namen und Push-Abos bleiben. Nur im Admin meldet man sich neu an.

## Zurück, falls etwas nicht geht

**Vor Schritt 5** reicht: die zwei Zeilen aus der alten `.htaccess` nehmen, alten Cron wieder anlegen.

**Nach Schritt 5** stehen neue Bestellungen und verschickte Erinnerungen nur in der neuen Datenbank. Deshalb in dieser Reihenfolge:

1. Neuen Cron löschen.
2. Neue Website anhalten: dieselben zwei Zeilen in ihre `.htaccess`, direkt unter `RewriteEngine On`. Mit `curl` auf 503 prüfen.
3. Neue Datenbank exportieren. In der alten alle Tabellen löschen (der Abzug aus Umzugsschritt 3 ist die Sicherung), dann importieren.
4. Domain wieder mit der alten Website verbinden, dort die zwei Zeilen entfernen, alten Cron wieder anlegen.

Die alte Website und ihre Datenbank erst nach zwei Wochen ohne Auffälligkeiten löschen. Die heruntergeladenen SQL-Dateien enthalten
Namen und IBANs: nach dem Umzug löschen, auch aus dem Papierkorb.

## Danach

- Updates: `deploy/build-agentur.sh`, Inhalt in der Reihenfolge von oben hochladen, `pruefen.mjs`. Neue Migrationen vorher per phpMyAdmin.
- **403 auf allen Seiten:** Nach rund 50 Fehlerantworten (401, 404) in wenigen Sekunden sperrt das Hostinger-CDN die Adresse
  des Besuchers für etwa 5 Minuten, nur für diese Website. Ein Büro teilt sich meist eine Adresse. Im normalen Betrieb kommt das nicht vor.
- `gmp` und `bcmath` fehlen im Agentur-Hosting. Push läuft trotzdem; die Meldung der Bibliothek dazu unterdrückt `server/shared/push.php`.
- `deploy/agentur/index.php`, `paket.mjs` und `.htaccess` sind dieselben Dateien wie in `mayemedia_chat/agentur/`. Zuerst dort ändern, dann kopieren.
