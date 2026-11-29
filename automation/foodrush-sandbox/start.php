<?php

declare(strict_types=1);

$root = '/var/www/html/foodrush';
if (!is_dir($root) && !mkdir($root)) {
    throw new RuntimeException('Unable to create FoodRush sandbox directory.');
}

foreach (['admin', 'api', 'assets', 'customer', 'includes', 'merchant', 'uploads', 'auth.php', 'index.php', 'logout.php', 'onboarding.html'] as $entry) {
    $origin = "/source/$entry";
    if (!file_exists($origin)) {
        throw new RuntimeException("FoodRush source entry is missing: $entry");
    }
    passthru('cp -a ' . escapeshellarg($origin) . ' ' . escapeshellarg($root . '/'), $status);
    if ($status !== 0) {
        throw new RuntimeException("Unable to copy sandbox entry: $entry");
    }
}

$config = "$root/includes/db-connect.php";
if (is_link($config)) {
    throw new RuntimeException('The sandbox database configuration must be a regular file.');
}
$code = file_get_contents($config);
foreach (['host' => 'HOST', 'database' => 'NAME', 'username' => 'USER', 'password' => 'PASSWORD'] as $variable => $envSuffix) {
    $code = preg_replace('/^\$' . $variable . '\h*=.*$/m', '$' . $variable . " = getenv('FOODRUSH_DB_$envSuffix');", $code, 1, $count);
    if ($count !== 1) {
        throw new RuntimeException("Sandbox database configuration is missing \$$variable.");
    }
}
if (file_put_contents($config, $code) === false) {
    throw new RuntimeException('Unable to write sandbox database configuration.');
}
foreach (glob("$root/includes/*.sql") ?: [] as $file) {
    unlink($file);
}
passthru('chown -R www-data:www-data ' . escapeshellarg("$root/uploads"), $status);
if ($status !== 0) {
    throw new RuntimeException('Unable to prepare sandbox uploads.');
}
passthru(implode(' ', array_map('escapeshellarg', array_slice($argv, 1))), $status);
exit($status);
