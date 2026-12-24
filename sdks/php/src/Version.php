<?php

declare(strict_types=1);

namespace Dos\Law;

/**
 * Version and canonical endpoint constants for the DOS Legal Core PHP SDK.
 */
if (!class_exists(Version::class, false)) {
    final class Version
    {
        public const SDK_VERSION = '0.45.0';
        public const DEFAULT_BASE_URL = 'https://api.dos.ai/v1/law';
        public const DEFAULT_MCP_URL = 'https://api.dos.ai/mcp/law';
        public const DEFAULT_MCP_ENDPOINT = self::DEFAULT_MCP_URL;
        public const MCP_PROTOCOL_VERSION = '2025-03-26';
    }
}

if (!defined('Dos\\Law\\SDK_VERSION')) {
    define('Dos\\Law\\SDK_VERSION', Version::SDK_VERSION);
    define('Dos\\Law\\DEFAULT_BASE_URL', Version::DEFAULT_BASE_URL);
    define('Dos\\Law\\DEFAULT_MCP_URL', Version::DEFAULT_MCP_URL);
    define('Dos\\Law\\DEFAULT_MCP_ENDPOINT', Version::DEFAULT_MCP_ENDPOINT);
    define('Dos\\Law\\MCP_PROTOCOL_VERSION', Version::MCP_PROTOCOL_VERSION);
}
