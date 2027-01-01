// Read-only check of a deployed site, writes nothing:
//   node deploy/agentur/pruefen.mjs [https://mahlzeit.mayemedia.at]
const basis = new URL(process.argv[2] ?? "https://mahlzeit.mayemedia.at");
let rot = 0;
const melde = (name, ok, info = "") => {
  if (!ok) rot++;
  console.log(`${ok ? "ok " : "ROT"} ${name} ${info}`);
};
const hole = async (pfad, schema = "https:") => {
  const url = new URL(pfad, basis);
  url.protocol = schema;
  url.searchParams.set("pruefung", crypto.randomUUID()); // bypass the CDN cache
  const r = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(20_000) });
  return { status: r.status, kopf: r.headers, text: await r.text() };
};

const seiten = ["/", "/w/", "/w/s/abcdefgh12345678"];
for (const p of seiten) {
  const r = await hole(p);
  melde(`page ${p}`, r.status === 200 && r.text.includes('id="root"'), r.status);
  for (const [k, soll] of [
    ["content-security-policy", "frame-ancestors 'none'"], ["x-frame-options", "DENY"], ["referrer-policy", "no-referrer"],
    ["strict-transport-security", "max-age=31536000"], ["x-content-type-options", "nosniff"], ["cache-control", "no-cache"],
  ]) melde(`  ${k}`, (r.kopf.get(k) ?? "").includes(soll), r.kopf.get(k) ? "" : "missing");
  for (const [js] of r.text.matchAll(/\/(?:w\/)?assets\/[^"]+\.(?:js|css)/g)) melde(`  ${js}`, (await hole(js)).status === 200);
}
// .js that is not on disk reaches PHP only with ".htaccess support" switched on.
const sw = await hole("/w/sw.js");
melde("service worker", sw.status === 200 && /javascript/.test(sw.kopf.get("content-type") ?? ""), sw.status);
melde("manifest", (await hole("/w/manifest.webmanifest")).status === 200);

const me = await hole("/admin/api/me");
melde("admin API and database config", me.status === 200 && me.text.includes('"authenticated":false'), `${me.status} ${me.text.slice(0, 60)}`);
melde("workspace API rejects without token", (await hole("/api/sessions")).status === 401);

for (const p of ["/_server/shared/db.php", "/_server/cron/push_tick.php", "/_server/vendor/autoload.php", "/_inhalt/karte.php", "/.htaccess", "/assets/gibt-es-nicht.js"]) {
  const r = await hole(p);
  melde(`blocked ${p}`, [403, 404].includes(r.status) && !r.text.includes("<?php"), r.status);
}
const c = await hole("/config.php");
melde("config.php shows nothing", !/pass|vapid/i.test(c.text) && !c.text.includes("<?php"), c.status);
for (const p of ["/", "/w/"]) {
  const r = await hole(p, "http:");
  melde(`http ${p} redirects`, r.status === 301 && (r.kopf.get("location") ?? "").startsWith("https://"), r.status);
}
console.log(rot ? `${rot} failed` : "all good");
process.exitCode = rot ? 1 : 0;
