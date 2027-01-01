<?php
declare(strict_types=1);

// Auslieferung im Hostinger-Agentur-Hosting. Dort wirken Header aus der .htaccess nicht, aus PHP schon
// (gemessen 01.01.2027). Liefert nur, was in _inhalt/karte.php steht: kein Pfad aus der Anfrage wird je
// als Dateiname benutzt. Die Karte baut agentur/paket.mjs, hier stehen keine Regeln einzelner Websites.

define('AUSLIEFERUNG', true);

/** @param array<string, string> $kopf */
function kopfzeilen(array $kopf): void
{
    header_remove('X-Powered-By');
    foreach ($kopf as $name => $wert) {
        header("$name: $wert");
    }
}

/** Prüft eine Zeile aus einer .htpasswd: bcrypt ($2y$) oder Apache-MD5 ($apr1$). */
function passwort_stimmt(string $passwort, string $hash): bool
{
    if (str_starts_with($hash, '$2y$')) {
        return password_verify($passwort, $hash);
    }
    if (!preg_match('/^\$apr1\$([^$]{1,8})\$[.\/0-9A-Za-z]{22}$/', $hash, $m)) {
        return false;
    }
    return hash_equals($hash, apr1($passwort, $m[1]));
}

// PHPs crypt() kennt $apr1$ nicht. Ablauf wie apr_md5_encode() in Apache.
function apr1(string $passwort, string $salz): string
{
    $laenge = strlen($passwort);
    $text = $passwort . '$apr1$' . $salz;
    $b = md5($passwort . $salz . $passwort, true);
    for ($i = $laenge; $i > 0; $i -= 16) {
        $text .= substr($b, 0, min(16, $i));
    }
    for ($i = $laenge; $i > 0; $i >>= 1) {
        $text .= ($i & 1) ? "\0" : ($passwort[0] ?? '');
    }
    $b = md5($text, true);
    for ($i = 0; $i < 1000; $i++) {
        $neu = ($i & 1) ? $passwort : $b;
        $neu .= ($i % 3) ? $salz : '';
        $neu .= ($i % 7) ? $passwort : '';
        $neu .= ($i & 1) ? $b : $passwort;
        $b = md5($neu, true);
    }
    $zeichen = './0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
    $aus = '';
    $teil = static function (int $wert, int $stellen) use (&$aus, $zeichen): void {
        while ($stellen-- > 0) {
            $aus .= $zeichen[$wert & 0x3f];
            $wert >>= 6;
        }
    };
    foreach ([[0, 6, 12], [1, 7, 13], [2, 8, 14], [3, 9, 15], [4, 10, 5]] as [$x, $y, $z]) {
        $teil((ord($b[$x]) << 16) | (ord($b[$y]) << 8) | ord($b[$z]), 4);
    }
    $teil(ord($b[11]), 2);
    return '$apr1$' . $salz . '$' . $aus;
}

/**
 * Im Agentur-Hosting füllt PHP PHP_AUTH_USER nicht, der Kopf kommt über die .htaccess als REDIRECT_….
 * @return array{string, string} Name und Passwort, leer ohne Anmeldung
 */
function anmeldedaten(): array
{
    if (isset($_SERVER['PHP_AUTH_USER'])) {
        return [$_SERVER['PHP_AUTH_USER'], $_SERVER['PHP_AUTH_PW'] ?? ''];
    }
    $kopf = $_SERVER['HTTP_AUTHORIZATION'] ?? $_SERVER['REDIRECT_HTTP_AUTHORIZATION'] ?? '';
    $klar = preg_match('/^Basic\s+(\S+)$/i', $kopf, $m) ? base64_decode($m[1], true) : false;
    return $klar === false ? ['', ''] : explode(':', $klar, 2) + ['', ''];
}

/**
 * Gibt eine gepackte Datei aus. Die Pakete beginnen mit einer PHP-Sperre, direkt aufgerufen liefern sie 404.
 * @param array{paket: string, typ: string, etag: string, kopf: array<string, string>} $datei
 */
function ausgeben(array $datei, int $status, bool $nurKopf): never
{
    // Vor den Kopfzeilen öffnen: Ein Fehler darf weder Cache-Zeit noch ETag der Datei tragen.
    $strom = @fopen(__DIR__ . '/_inhalt/' . $datei['paket'], 'rb');
    if ($strom === false) {
        nicht_bereit();
    }
    kopfzeilen($datei['kopf']);
    if ($status === 200) {
        header('ETag: "' . $datei['etag'] . '"');
        // Das CDN schwächt das ETag beim Packen ab (W/"…", "…-gzip"), deshalb nur den Kern vergleichen.
        if (preg_match('/"' . $datei['etag'] . '(-\w+)?"/', $_SERVER['HTTP_IF_NONE_MATCH'] ?? '')) {
            http_response_code(304);
            exit;
        }
    }
    http_response_code($status);
    header('Content-Type: ' . $datei['typ']);
    if (!$nurKopf) {
        fseek($strom, AUSLIEFERUNG_SPERRE);
        fpassthru($strom);
    }
    exit;
}

function nicht_bereit(): never
{
    http_response_code(503);
    header('Cache-Control: no-store');
    header('Retry-After: 5');
    exit;
}

/**
 * Während eines Uploads kann eine der beiden Karten kurz fehlen, nie beide zugleich (Reihenfolge im
 * Workflow). Eine abgeschnittene Datei ergibt einen ParseError, und der lässt sich abfangen.
 * @return array<string, mixed>
 */
function karte_laden(): array
{
    foreach (['karte.php', 'karte-reserve.php'] as $name) {
        try {
            $karte = @include __DIR__ . '/_inhalt/' . $name;
            if (is_array($karte)) {
                return $karte;
            }
        } catch (Throwable) {
            // weiter mit der Reserve
        }
    }
    nicht_bereit();
}

$karte = karte_laden();
define('AUSLIEFERUNG_SPERRE', $karte['sperre']);

$methode = $_SERVER['REQUEST_METHOD'] ?? 'GET';
$nurKopf = $methode === 'HEAD';
[$rohpfad, $abfrage] = explode('?', $_SERVER['REQUEST_URI'] ?? '/', 2) + [1 => ''];
$pfad = rawurldecode($rohpfad);

// --- https und Haupt-Domain ------------------------------------------------
$host = strtolower($_SERVER['HTTP_HOST'] ?? '');
$sicher = ($_SERVER['HTTPS'] ?? '') === 'on' || ($_SERVER['HTTP_X_FORWARDED_PROTO'] ?? '') === 'https';
// Nur die eigene Vorschau-Adresse von Hostinger bleibt neben der Haupt-Domain stehen.
$vorschau = preg_match('/^[a-z0-9-]+\.hostingersite\.com$/', $host) === 1;
$zielhost = $vorschau ? $host : $karte['host'];

$umleiten = static function (string $ziel, int $status) use ($karte): never {
    kopfzeilen($karte['kopf']);
    // Nie zwischenspeichern: Das CDN trennt http und https nicht sicher, sonst droht eine Schleife.
    header('Cache-Control: no-store');
    header("Location: $ziel", true, $status);
    exit;
};
$mitAbfrage = static fn (string $ziel): string => $abfrage === '' ? $ziel : $ziel . (str_contains($ziel, '?') ? '&' : '?') . $abfrage;

if (!$sicher || $host !== $zielhost) {
    // 308 hält die Methode: Ein POST bliebe ein POST.
    $umleiten($mitAbfrage("https://$zielhost" . '/' . ltrim($rohpfad, '/')), in_array($methode, ['GET', 'HEAD'], true) ? 301 : 308);
}

// --- eigene PHP-Teile (API) -------------------------------------------------
foreach ($karte['php'] as $anfang => $skript) {
    if (str_starts_with($pfad, $anfang)) {
        kopfzeilen($karte['kopf']);
        require __DIR__ . '/' . $skript;
        exit;
    }
}

$dateien = $karte['dateien'];
$datei = $pfad;
if (!isset($dateien[$pfad]) && !isset($dateien["$pfad/"])) {
    foreach ($karte['umschreibungen'] as [$muster, $ziel]) {
        if (preg_match($muster, $pfad)) {
            $datei = $ziel;
            break;
        }
    }
}

// --- Anmeldung, vor Weiterleitung und 404: Beide verraten sonst, was es gibt ---
foreach ($karte['anmeldung'] as $anfang => ['bereich' => $bereich, 'name' => $name, 'hash' => $hash]) {
    // Auch das Ziel einer Umschreibung prüfen, sonst führte sie an der Anmeldung vorbei.
    if (!str_starts_with($pfad, $anfang) && !str_starts_with($datei, $anfang)) {
        continue;
    }
    [$eingabeName, $eingabePasswort] = anmeldedaten();
    $nameStimmt = hash_equals($name, $eingabeName);
    $passwortStimmt = passwort_stimmt($eingabePasswort, $hash);
    if (!$nameStimmt || !$passwortStimmt) {
        kopfzeilen($karte['kopf']);
        header('Cache-Control: no-store');
        header('WWW-Authenticate: Basic realm="' . $bereich . '", charset="UTF-8"');
        http_response_code(401);
        exit;
    }
}

// --- Weiterleitungen --------------------------------------------------------
foreach ($karte['umleitungen'] as [$muster, $ziel, $status]) {
    if (preg_match($muster, $pfad)) {
        $umleiten($mitAbfrage("https://$zielhost" . preg_replace($muster, $ziel, $pfad)), $status);
    }
}
if (!isset($dateien[$pfad]) && isset($dateien["$pfad/"])) {
    $umleiten($mitAbfrage("https://$zielhost$rohpfad/"), 301);
}

if (!$nurKopf && $methode !== 'GET') {
    kopfzeilen($karte['kopf']);
    header('Allow: GET, HEAD');
    header('Cache-Control: no-store');
    http_response_code(405);
    exit;
}

if (isset($dateien[$datei])) {
    ausgeben($dateien[$datei], 200, $nurKopf);
}
// Das CDN merkt sich auch 404-Antworten (gemessen: rund drei Minuten), deshalb no-store.
$fehler = $karte['fehlerseite'];
$fehler['kopf']['Cache-Control'] = 'no-store';
ausgeben($fehler, 404, $nurKopf);
