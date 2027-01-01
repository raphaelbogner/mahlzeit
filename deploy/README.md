# Deployment — Mahlzeit auf Hostinger Shared Hosting

Diese Anleitung beschreibt einen kompletten Deploy von einem sauberen Stand
in die Produktion. Quelle für alle Architekturentscheidungen ist `PLAN.md`,
insbesondere die Sektionen 5 (Struktur), 7 (Phase 6) und 11 (.htaccess).

**Umzug ins Agentur-Hosting:** eigener Bauweg und Ablauf in `docs/UMZUG-AGENTUR-HOSTING.md`.

---

## 1. Voraussetzungen

- Hostinger-Plan mit PHP ≥ 8.2 und MySQL (Web-Plan reicht).
- FTP/SFTP-Zugang oder hPanel-Filemanager.
- phpMyAdmin-Zugang (in hPanel verlinkt).
- Lokal: `node` ≥ 24 und `bash` (Git Bash unter Windows).
- Eine Domain, die auf `public_html/` zeigt, und SSL aktiviert
  (hPanel → Free Lets Encrypt).

---

## 2. Build erzeugen

Aus dem Repo-Root:

```bash
deploy/build.sh
```

Das Skript:

1. baut `client/` (Workspace-App, `base: '/w/'`),
2. baut `admin/` (Admin-App, `base: '/'`),
3. legt `deploy/output/` an, kopiert beide Frontends, die drei PHP-Bäume
   (`server/api/`, `server/admin/` → `admin-api/`, `server/shared/`),
   `schema.sql`, `seed.php` und schreibt das kombinierte `.htaccess`.

Ergebnis:

```
deploy/output/
├── index.html         # Admin-App (Login-Seite an der Domain-Wurzel)
├── assets/            # Admin-App-Bundle
├── favicon.svg
├── icons.svg
├── w/
│   ├── index.html     # Workspace-App
│   └── assets/
├── api/               # Workspace-API (PHP)
├── admin-api/         # Admin-API (PHP, vom Repo-Pfad server/admin/ umbenannt)
├── shared/            # Gemeinsame PHP-Helpers (db.php, ids.php, iban.php)
├── schema.sql         # einmalig in phpMyAdmin importieren, danach löschen
├── seed.php           # einmalig per CLI ausführen, DANACH LÖSCHEN
└── .htaccess
```

---

## 3. Datenbank anlegen (phpMyAdmin)

1. hPanel → **Datenbanken → MySQL-Datenbanken**: neue DB anlegen
   (Name, Benutzer, Passwort notieren).
2. hPanel → **phpMyAdmin** öffnen, neue DB auswählen.
3. Tab **Importieren** → `deploy/output/schema.sql` hochladen → **OK**.
4. Schnellprüfung: in der Tabellenliste sollten u.a. `workspaces`,
   `sessions`, `items`, `restaurants`, `dishes`, `dish_option_groups`,
   `dish_options`, `admins` erscheinen.

---

## 4. `config.php` auf dem Server erstellen

`config.php` liegt **außerhalb** von `public_html/` (eine Ebene höher) und
ist niemals im Git. Im Filemanager bzw. per SFTP unter `/home/<user>/`
folgende Datei anlegen — direkt neben `public_html/`:

```php
<?php
return [
    'db' => [
        'host' => 'localhost',
        'port' => 3306,
        'name' => '<DB-Name aus Schritt 3>',
        'user' => '<DB-User aus Schritt 3>',
        'pass' => '<DB-Passwort aus Schritt 3>',
    ],
    'admin_session_name' => 'mahlzeit_admin',
];
```

Hinweis: `server/shared/db.php` sucht `config.php` u.a. unter
`dirname(DOCUMENT_ROOT) . '/config.php'`, also exakt diese Position.

---

## 5. Dateien hochladen

`deploy/output/` ist nicht der Server-Root — der **Inhalt** dieses
Verzeichnisses gehört nach `public_html/`. Per SFTP/Filemanager:

```
public_html/
├── index.html
├── assets/
├── favicon.svg
├── icons.svg
├── w/
├── api/
├── admin-api/
├── shared/
├── schema.sql
├── seed.php
└── .htaccess
```

`config.php` liegt **eine Ebene höher**, nicht in `public_html/`.

Tipp: vor dem ersten Upload `public_html/` leeren (außer einer evtl.
vom Hoster vorinstallierten `.well-known/`-Struktur).

---

## 6. Initialen Admin anlegen (`seed.php`)

`seed.php` läuft ausschließlich per CLI. Hostinger bietet je nach Plan
SSH-Zugang oder einen Browser-Terminal in hPanel. SSH-Beispiel:

```bash
ssh u<id>@<host> -p 65002
cd public_html
php seed.php <username> <passwort>
```

Erwartete Ausgabe: `Admin user "<username>" created.`

Alternative ohne CLI: in phpMyAdmin direkt einen Admin per SQL einfügen.
`password_hash` muss mit `password_hash($pw, PASSWORD_DEFAULT)` (PHP 8)
erzeugt sein.

---

## 7. `seed.php` und `schema.sql` löschen

Sobald der Admin existiert:

```bash
rm public_html/seed.php
rm public_html/schema.sql
```

Beide Dateien werden nach dem Erst-Setup nicht mehr gebraucht und gehören
nicht in eine Produktions-Webroot.

---

## 8. Smoke-Test

1. `https://<deinedomain>/` → Admin-Login-Seite muss laden (HTML kommt
   aus `index.html`, Bundle aus `/assets/`).
2. Mit den Credentials aus Schritt 6 einloggen.
3. Im Admin einen Workspace anlegen → Share-Link kopieren.
4. `https://<deinedomain>/w/?w=<token>` → Workspace-App muss laden.
5. Im Workspace einen Namen + IBAN setzen, eine Sammelbestellung anlegen,
   einen Eintrag hinzufügen.
6. Zurück im Admin: Workspace-Detail öffnen → Stats und Aktive-Nutzer-
   Liste sollten die gerade erzeugten Daten widerspiegeln.

Wenn etwas hängt, in dieser Reihenfolge prüfen:

- Browser-DevTools → Network: liefern `/admin/api/me` und `/api/sessions`
  JSON statt HTML? Falls HTML, greift `.htaccess` nicht.
- hPanel → Apache-Errorlog: typische Stolperer sind fehlende
  `mod_rewrite`-Aktivierung oder ein falscher `config.php`-Pfad
  (`config.php not found` aus `shared/db.php`).
- Admin-Cookie: muss `Secure` + `HttpOnly` haben — also nur über HTTPS
  testen, nicht über die rohe IP.

---

## 9. Re-Deploys

Bei späteren Updates:

1. Lokal `deploy/build.sh` neu laufen lassen.
2. `deploy/output/` hochladen — Inhalt von `public_html/` überschreiben,
   **aber** `config.php` (liegt eh außerhalb) und ggf. existierende
   Backups in Ruhe lassen.
3. Falls neue Migrationsdateien unter `deploy/output/migrations/`
   liegen, die du noch nicht ausgeführt hast: in phpMyAdmin importieren
   (siehe nächster Abschnitt).
4. `seed.php` nach dem Upload erneut löschen, falls das Skript es wieder
   mit kopiert hat. `schema.sql` braucht es nach dem Erst-Setup nicht
   mehr — gerne ebenfalls löschen.

---

## 10. Datenbank-Migrationen

`schema.sql` beim Erst-Setup einmal importieren, danach nie wieder. Die
Datei ist nicht auf dem neuesten Stand: Nach ihr alle Migrationen der Reihe
nach importieren, sonst fehlen Spalten (gefunden am 01.01.2027). Für bestehende Deployments liegen unter
`server/migrations/` (bzw. `deploy/output/migrations/` nach dem Build)
nummerierte Migrationsskripte.

Workflow:

1. Im Repo neue Migration sehen (z. B. `003_…sql`)?
2. Local `deploy/build.sh` neu bauen → die neuen Migrationen landen in
   `deploy/output/migrations/`.
3. Per phpMyAdmin auf der Hostinger-DB die noch nicht ausgeführten
   Migrationen **in der Reihenfolge ihrer Nummern** importieren.
4. Erst danach (oder zugleich) die neuen PHP/Frontend-Files hochladen.

Die Migrationen sind idempotent (`IF NOT EXISTS`), du kannst sie also
auch unbesorgt mehrfach ausführen — z. B. wenn unklar ist, ob eine
Migration schon lief. Trotzdem: am sichersten zwischen Migrationsnummern
und Code-Versionen Buch führen, etwa per kurzer Notiz im Repo oder in
hPanel-Notizen.

Aktuell vorhandene Migrationen:

- `001_payment_tracking.sql` — `sessions.paid_by_*` und `items.paid_at`
  für die „Wer hat bezahlt?"-Funktion.
- `002_option_group_templates.sql` — neue Tabellen für die
  Optionsgruppen-Templates im Restaurant-Editor.
