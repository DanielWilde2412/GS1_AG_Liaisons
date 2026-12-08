<?php
// GitHub-backed dataset editor: GitHub App token exchange (generic; same file for every tool).
//
// GET  -> { "client_id": "Iv23li..." }        (public; lets the page start sign-in)
// POST { "code": "..." }                      -> user access token (+ refresh token)
// POST { "refresh_token": "..." }             -> renewed tokens
//
// The client secret is read from a config file ONE LEVEL ABOVE this folder and
// is never sent to the browser. See github-oauth-config.example.php.
//   github-oauth-config-<this folder's name>.php   if it exists: a GitHub App just for this tool
//   github-oauth-config.php                        otherwise: shared by every tool in that folder

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');
header('X-Content-Type-Options: nosniff');

function respond($status, $data) {
    http_response_code($status);
    echo json_encode($data);
    exit;
}

$ownConfig = dirname(__DIR__) . '/github-oauth-config-' . basename(__DIR__) . '.php';
$configFile = is_file($ownConfig) ? $ownConfig : dirname(__DIR__) . '/github-oauth-config.php';
if (!is_file($configFile)) {
    respond(500, ['error' => 'server_not_configured', 'error_description' => 'github-oauth-config-' . basename(__DIR__) . '.php or github-oauth-config.php not found one level above the editor folder']);
}
$config = require $configFile;
$clientId = isset($config['GITHUB_CLIENT_ID']) ? trim($config['GITHUB_CLIENT_ID']) : '';
$clientSecret = isset($config['GITHUB_CLIENT_SECRET']) ? trim($config['GITHUB_CLIENT_SECRET']) : '';
if ($clientId === '' || $clientSecret === '') {
    respond(500, ['error' => 'server_not_configured', 'error_description' => 'GITHUB_CLIENT_ID or GITHUB_CLIENT_SECRET is empty']);
}

$method = isset($_SERVER['REQUEST_METHOD']) ? $_SERVER['REQUEST_METHOD'] : 'GET';

if ($method === 'GET') {
    respond(200, ['client_id' => $clientId]);
}
if ($method !== 'POST') {
    respond(405, ['error' => 'method_not_allowed']);
}

// Only accept calls from pages on this same site.
if (!empty($_SERVER['HTTP_ORIGIN'])) {
    $originHost = parse_url($_SERVER['HTTP_ORIGIN'], PHP_URL_HOST);
    $thisHost = isset($_SERVER['HTTP_HOST']) ? preg_replace('/:\d+$/', '', $_SERVER['HTTP_HOST']) : '';
    if (!$originHost || strcasecmp($originHost, $thisHost) !== 0) {
        respond(403, ['error' => 'forbidden_origin']);
    }
}

$input = json_decode(file_get_contents('php://input'), true);
if (!is_array($input)) {
    respond(400, ['error' => 'bad_request', 'error_description' => 'Expected a JSON body']);
}

$params = ['client_id' => $clientId, 'client_secret' => $clientSecret];
if (!empty($input['code']) && is_string($input['code'])) {
    $params['code'] = $input['code'];
} elseif (!empty($input['refresh_token']) && is_string($input['refresh_token'])) {
    $params['grant_type'] = 'refresh_token';
    $params['refresh_token'] = $input['refresh_token'];
} else {
    respond(400, ['error' => 'bad_request', 'error_description' => 'Send "code" or "refresh_token"']);
}

if (!function_exists('curl_init')) {
    respond(500, ['error' => 'server_not_configured', 'error_description' => 'The PHP curl extension is not enabled']);
}

$ch = curl_init('https://github.com/login/oauth/access_token');
curl_setopt_array($ch, [
    CURLOPT_POST => true,
    CURLOPT_POSTFIELDS => http_build_query($params),
    CURLOPT_HTTPHEADER => ['Accept: application/json', 'User-Agent: gs1-glossary-editor'],
    CURLOPT_RETURNTRANSFER => true,
    CURLOPT_TIMEOUT => 20,
]);
$raw = curl_exec($ch);
$httpStatus = curl_getinfo($ch, CURLINFO_HTTP_CODE);
$curlError = curl_error($ch);
curl_close($ch);

if ($raw === false) {
    respond(502, ['error' => 'upstream_unreachable', 'error_description' => $curlError]);
}
$data = json_decode($raw, true);
if (!is_array($data)) {
    respond(502, ['error' => 'upstream_bad_response']);
}
if (!empty($data['error'])) {
    respond(400, [
        'error' => $data['error'],
        'error_description' => isset($data['error_description']) ? $data['error_description'] : $data['error'],
    ]);
}

// Pass back only the token fields.
$out = [];
foreach (['access_token', 'expires_in', 'refresh_token', 'refresh_token_expires_in', 'token_type', 'scope'] as $k) {
    if (isset($data[$k])) $out[$k] = $data[$k];
}
respond($httpStatus >= 200 && $httpStatus < 300 ? 200 : 502, $out);
