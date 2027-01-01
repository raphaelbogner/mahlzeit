// Packt eine fertig gebaute statische Website für das Hostinger-Agentur-Hosting (siehe index.php).
// Ergebnis: index.php, .htaccess, _inhalt/ und die Dateien, die der Server selbst ausliefern darf.
// Im öffentlichen Ordner liegt dann keine Seite im Klartext: Ist „.htaccess support“ in hPanel aus,
// fehlen höchstens .js-Dateien, aber nie die Sicherheits-Header.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const hier = path.dirname(fileURLToPath(import.meta.url));
const SPERRE = "<?php http_response_code(404); exit; __halt_compiler();";
const TYPEN = {
  ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "application/javascript; charset=utf-8",
  ".json": "application/json", ".webmanifest": "application/manifest+json", ".txt": "text/plain; charset=utf-8",
  ".xml": "application/xml; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg",
  ".webp": "image/webp", ".avif": "image/avif", ".ico": "image/x-icon", ".woff2": "font/woff2", ".mp4": "video/mp4",
};

/** JavaScript-Wert als PHP-Ausdruck. Einfache Anführungszeichen: PHP wertet darin nichts aus. */
export function alsPhp(wert) {
  if (typeof wert === "string") return `'${wert.replace(/[\\']/g, "\\$&")}'`;
  if (typeof wert === "number" || typeof wert === "boolean") return String(wert);
  if (Array.isArray(wert)) return `[${wert.map(alsPhp).join(", ")}]`;
  return `[${Object.entries(wert).map(([k, v]) => `${alsPhp(k)} => ${alsPhp(v)}`).join(", ")}]`;
}

function alleDateien(ordner, unter = "") {
  return fs.readdirSync(path.join(ordner, unter), { withFileTypes: true }).flatMap((e) => {
    const rel = path.posix.join(unter, e.name);
    return e.isDirectory() ? alleDateien(ordner, rel) : [rel];
  });
}

/**
 * @param {object} o
 * @param {string} o.quelle fertiger Build
 * @param {string} o.ziel Ausgabeordner, wird neu angelegt
 * @param {string} o.host Haupt-Domain; alle anderen leiten dorthin um
 * @param {Record<string, string>} o.kopf Header für jede Antwort
 * @param {[RegExp, Record<string, string>][]} [o.regeln] zusätzliche Header je Pfad, spätere gewinnen
 * @param {RegExp} [o.statisch] Pfade, die der Server direkt ausliefert. Nur Dateien mit Inhalts-Hash im
 *   Namen: Hostinger erlaubt Browsern, sie ein Jahr lang zu behalten.
 * @param {[RegExp, string, number][]} [o.umleitungen]
 * @param {[RegExp, string][]} [o.umschreibungen]
 * @param {Record<string, string>} [o.typen] Inhaltstyp je Pfad, für Dateien ohne Endung
 * @param {Record<string, {bereich: string, htpasswd: string}>} [o.anmeldung] Pfadanfang → Anmeldung
 * @param {Record<string, string>} [o.php] Pfadanfang → eigenes PHP-Skript, prüft seine Anmeldung selbst
 */
export function packe({ quelle, ziel, host, kopf, regeln = [], statisch, umleitungen = [], umschreibungen = [], typen = {}, anmeldung = {}, php = {} }) {
  fs.rmSync(ziel, { recursive: true, force: true });
  const inhalt = path.join(ziel, "_inhalt");
  fs.mkdirSync(inhalt, { recursive: true });

  const dateien = {};
  for (const rel of alleDateien(quelle).sort()) {
    const url = `/${rel}`;
    if (/(^|\/)\.ht|\.(php\d?|phtml|phar)$/i.test(rel)) throw new Error(`[agentur] ${rel} gehört nicht in die Auslieferung`);
    if (statisch?.test(url)) {
      fs.mkdirSync(path.dirname(path.join(ziel, rel)), { recursive: true });
      fs.copyFileSync(path.join(quelle, rel), path.join(ziel, rel));
      continue;
    }
    const roh = fs.readFileSync(path.join(quelle, rel));
    const typ = typen[url] ?? TYPEN[path.extname(rel).toLowerCase()];
    if (!typ) throw new Error(`[agentur] Kein Inhaltstyp für ${rel}`);
    const etag = crypto.createHash("sha256").update(roh).digest("hex").slice(0, 20);
    // Name aus Sperre und Inhalt: Ein Deploy überschreibt nie ein Paket, das die alte Karte noch ausliefert.
    const gepackt = Buffer.concat([Buffer.from(SPERRE), roh]);
    const paket = `${crypto.createHash("sha256").update(gepackt).digest("hex").slice(0, 20)}.php`;
    fs.writeFileSync(path.join(inhalt, paket), gepackt);
    const eintrag = { paket, typ, etag, kopf: Object.assign({}, kopf, ...regeln.filter(([m]) => m.test(url)).map(([, k]) => k)) };
    dateien[url] = eintrag;
    if (path.posix.basename(rel) === "index.html") dateien[url.slice(0, -"index.html".length)] = eintrag;
  }
  if (!dateien["/404.html"]) throw new Error("[agentur] 404.html fehlt");

  const muster = (r) => `~${r.source.replace(/\\\//g, "/").replace(/~/g, "\\~")}~D${r.flags.replace(/[^imu]/g, "")}`;
  const karte = {
    sperre: SPERRE.length,
    host,
    kopf,
    dateien,
    fehlerseite: dateien["/404.html"],
    umleitungen: umleitungen.map(([m, z, s]) => [muster(m), z, s]),
    umschreibungen: umschreibungen.map(([m, z]) => [muster(m), z]),
    anmeldung: Object.fromEntries(Object.entries(anmeldung).map(([anfang, { bereich, htpasswd }]) => {
      const treffer = /^([a-z0-9_-]+):(\$(?:apr1|2y)\$\S+)$/i.exec(htpasswd.trim());
      if (!treffer) throw new Error(`[agentur] Anmeldung für ${anfang} hat nicht die Form name:$apr1$…`);
      return [anfang, { bereich, name: treffer[1], hash: treffer[2] }];
    })),
    php,
  };
  for (const [, z] of karte.umschreibungen) if (!dateien[z]) throw new Error(`[agentur] Umschreibung zeigt auf ${z}, das es nicht gibt`);
  const text = `<?php\n// Erzeugt von agentur/paket.mjs, nicht von Hand ändern.\nif (!defined('AUSLIEFERUNG')) { http_response_code(404); exit; }\nreturn ${alsPhp(karte)};\n`;
  for (const f of ["karte.php", "karte-reserve.php"]) fs.writeFileSync(path.join(inhalt, f), text);
  for (const f of ["index.php", ".htaccess"]) fs.copyFileSync(path.join(hier, f), path.join(ziel, f));
  return { seiten: Object.keys(dateien).length };
}
