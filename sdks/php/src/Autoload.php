<?php

declare(strict_types=1);

namespace Dos\Law;

if (!defined('DOS_LAW_AUTOLOAD_REGISTERED')) {
    define('DOS_LAW_AUTOLOAD_REGISTERED', true);

    spl_autoload_register(static function (string $class): void {
        $prefix = 'Dos\\Law\\';
        if (!str_starts_with($class, $prefix)) {
            return;
        }

        $relative = substr($class, strlen($prefix));
        if ($relative === '') {
            return;
        }

        $file = __DIR__ . '/' . str_replace('\\', '/', $relative) . '.php';
        if (is_file($file)) {
            require_once $file;
        }
    });

    // Load non-class constants and helper functions eagerly for zero-Composer usage.
    require_once __DIR__ . '/Version.php';
    require_once __DIR__ . '/Constants.php';
    require_once __DIR__ . '/TaxCode.php';
    require_once __DIR__ . '/Uri.php';
    require_once __DIR__ . '/Webhooks.php';
}
