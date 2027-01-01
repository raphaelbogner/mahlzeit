// Builds deploy/output-agentur/ for Hostinger Agency hosting, where headers
// set in .htaccess have no effect but headers set by PHP do.
//
//   npm run build in client/ and admin/ first, then:
//   node deploy/agentur/bauen.mjs        (deploy/build-agentur.sh does both)
//
// index.php, paket.mjs and .htaccess are shared with mayemedia_chat/agentur/.
// Change them there first, then copy.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { packe } from "./paket.mjs";

const hier = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(hier, "..", "..");
const server = path.join(root, "server");
const ziel = path.resolve(hier, "..", "output-agentur");

for (const f of ["client/dist/index.html", "admin/dist/index.html", "server/vendor/autoload.php"]) {
  if (!fs.existsSync(path.join(root, f))) throw new Error(`${f} is missing, run deploy/build-agentur.sh`);
}

const quelle = fs.mkdtempSync(path.join(os.tmpdir(), "mahlzeit-"));
try {
  fs.cpSync(path.join(root, "admin/dist"), quelle, { recursive: true });
  fs.cpSync(path.join(root, "client/dist"), path.join(quelle, "w"), { recursive: true });
  fs.writeFileSync(path.join(quelle, "404.html"), '<!doctype html><html lang="de"><meta charset="utf-8"><title>Nicht gefunden</title><p>Nicht gefunden</p></html>\n');

  packe({
    quelle,
    ziel,
    host: "mahlzeit.mayemedia.at",
    kopf: {
      // Shared links carry the workspace token in the URL (?w=). Without this
      // policy the browser would send it along to external sites.
      "Referrer-Policy": "no-referrer",
      "Strict-Transport-Security": "max-age=31536000",
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "DENY",
      "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
      // style-src needs 'unsafe-inline' for React style attributes.
      "Content-Security-Policy": "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.bunny.net; font-src 'self' https://fonts.bunny.net; img-src 'self' data: blob:; connect-src 'self'; worker-src 'self'; manifest-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'",
      "Cache-Control": "no-cache",
    },
    regeln: [[/^\/(w\/)?(icons\/|icons\.svg|favicon\.svg)/, { "Cache-Control": "public, max-age=604800" }]],
    statisch: /^\/(w\/)?assets\//,
    php: { "/admin/api/": "_server/admin/index.php", "/api/": "_server/api/index.php" },
    // SPA fallbacks. Missing bundles stay a 404: HTML in place of a script
    // would only produce a confusing error in the browser.
    umschreibungen: [
      [/^\/w\/(?!assets\/)/, "/w/index.html"],
      [/^\/(?!w\/|assets\/|_|index\.php|\.)/, "/index.html"],
    ],
  });
} finally {
  fs.rmSync(quelle, { recursive: true, force: true });
}

// The leading underscore keeps _server/ out of reach (see .htaccess). The
// folders stay siblings, so their relative require paths keep working.
// Only PHP files: should .htaccess support ever be off, the server would hand
// out anything else as a download. schema.sql, seed.php and migrations/ are not
// shipped either, import them via phpMyAdmin.
for (const d of ["api", "admin", "shared", "cron", "vendor"]) {
  fs.cpSync(path.join(server, d), path.join(ziel, "_server", d), {
    recursive: true,
    filter: (q) => fs.statSync(q).isDirectory() || q.endsWith(".php"),
  });
}
console.log(`[agentur] ${ziel}`);
