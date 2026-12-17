<?php

declare(strict_types=1);

namespace Dos\Law;

/**
 * Strict ASCII Vietnamese taxpayer identification number (MST / CCCD HKD)
 * validator and classifier matching DOS/DOS.AI `business-risk.ts` contracts.
 *
 * Accepted formats (strict ASCII digits only, no leading/trailing whitespace or newlines):
 *  - 10 digits: enterprise (`0101234567`)
 *  - 10-3 digits: branch (`0101234567-001`)
 *  - 12 digits: household / individual CCCD (`012345678901`)
 */
if (!class_exists(TaxCode::class, false)) {
    final class TaxCode
    {
        public const PATTERN = '/\A(?:[0-9]{10}(?:-[0-9]{3})?|[0-9]{12})\z/';

        public const KIND_ENTERPRISE = 'enterprise';
        public const KIND_BRANCH = 'branch';
        public const KIND_HOUSEHOLD = 'household';

        /**
         * Report whether $code is a syntactically valid strict-ASCII Vietnamese tax code.
         */
        public static function isValid(string $code): bool
        {
            return preg_match(self::PATTERN, $code) === 1;
        }

        /**
         * Classify a syntactically valid Vietnamese tax code into
         * 'enterprise' (10 digits), 'branch' (10-3), or 'household' (12 digits).
         *
         * @throws \InvalidArgumentException when $code is not a valid strict-ASCII Vietnamese tax code.
         */
        public static function classifyKind(string $code): string
        {
            if (!self::isValid($code)) {
                throw new \InvalidArgumentException(
                    'Expected a valid Vietnamese tax code (10-digit enterprise, 10-3 branch, or 12-digit CCCD HKD).'
                );
            }

            if (strlen($code) === 12) {
                return self::KIND_HOUSEHOLD;
            }
            if (str_contains($code, '-')) {
                return self::KIND_BRANCH;
            }

            return self::KIND_ENTERPRISE;
        }
    }
}

if (!function_exists('Dos\\Law\\isValidTaxCode')) {
    function isValidTaxCode(string $code): bool
    {
        return TaxCode::isValid($code);
    }

    function classifyTaxCodeKind(string $code): string
    {
        return TaxCode::classifyKind($code);
    }
}
