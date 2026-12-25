# frozen_string_literal: true

module DosLaw
  # Strict ASCII Vietnamese taxpayer identification number (MST / CCCD HKD)
  # validator, normalizer, classifier, and MST check-digit helper.
  #
  # Accepted syntactic formats (strict ASCII digits only, no leading/trailing whitespace):
  # - 10 digits: enterprise (`0101234567`)
  # - 10-3 digits: branch (`0101234567-001`)
  # - 12 digits: household / individual CCCD (`012345678901`)
  module TaxCode
    PATTERN = /\A(?:[0-9]{10}(?:-[0-9]{3})?|[0-9]{12})\z/
    MST_10_OR_13_PATTERN = /\A([0-9]{10})(?:-[0-9]{3})?\z/
    MST_WEIGHTS = [31, 29, 23, 19, 17, 13, 7, 5, 3].freeze

    KIND_ENTERPRISE = "enterprise"
    KIND_BRANCH = "branch"
    KIND_HOUSEHOLD = "household"

    module_function

    # Report whether `code` is a syntactically valid strict-ASCII Vietnamese tax code.
    def valid?(code)
      return false unless code.is_a?(String)

      PATTERN.match?(code)
    end

    alias is_valid valid?
    module_function :is_valid

    # Trim horizontal ASCII whitespace (" " and "\t") and validate a Vietnamese tax code.
    # Rejects newlines, Unicode digits, and invalid lengths.
    def normalize(raw)
      unless raw.is_a?(String)
        raise ArgumentError, "Expected a valid Vietnamese tax code string."
      end

      trimmed = raw.gsub(/\A[ \t]+|[ \t]+\z/, "")
      unless valid?(trimmed)
        raise ArgumentError,
              "Expected a valid Vietnamese tax code (10-digit enterprise, 10-3 branch, or 12-digit CCCD HKD)."
      end

      trimmed
    end

    # Classify a syntactically valid Vietnamese tax code into
    # 'enterprise' (10 digits), 'branch' (10-3), or 'household' (12 digits).
    def classify_kind(code)
      unless valid?(code)
        raise ArgumentError,
              "Expected a valid Vietnamese tax code (10-digit enterprise, 10-3 branch, or 12-digit CCCD HKD)."
      end

      return KIND_HOUSEHOLD if code.bytesize == 12
      return KIND_BRANCH if code.include?("-")

      KIND_ENTERPRISE
    end

    # Verify the Vietnam Ministry of Finance modulo-11 check digit (10th digit)
    # on a 10-digit enterprise MST or 13-digit (`XXXXXXXXXX-XXX`) branch MST.
    # Returns false for invalid syntax, 12-digit CCCD numbers (which do not use MST mod-11),
    # or check-digit mismatch.
    def valid_check_digit?(code)
      return false unless code.is_a?(String)

      match = MST_10_OR_13_PATTERN.match(code)
      return false unless match

      base10 = match[1]
      weighted_sum = 0
      MST_WEIGHTS.each_with_index do |weight, idx|
        weighted_sum += (base10.getbyte(idx) - 48) * weight
      end
      expected = 10 - (weighted_sum % 11)
      return false if expected == 10

      expected == (base10.getbyte(9) - 48)
    end
  end
end
