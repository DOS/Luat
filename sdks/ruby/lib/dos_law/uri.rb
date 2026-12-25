# frozen_string_literal: true

require "uri"

module DosLaw
  # Canonical Vietnamese Legal URI (ELI / AKN-inspired) parser, validator, and builder
  # plus official identifier/URL validators matching specs/canonical-uri.md and
  # specs/evidence-pack.schema.json.
  module Uri
    SEGMENT_PART = "part"
    SEGMENT_CHAPTER = "ch"
    SEGMENT_SECTION = "sec"
    SEGMENT_ARTICLE = "art"
    SEGMENT_CLAUSE = "cl"
    SEGMENT_POINT = "pt"
    SEGMENT_APPENDIX = "app"

    SEGMENT_TO_NODE_TYPE = {
      SEGMENT_PART => "chapter",
      SEGMENT_CHAPTER => "chapter",
      SEGMENT_SECTION => "section",
      SEGMENT_ARTICLE => "article",
      SEGMENT_CLAUSE => "clause",
      SEGMENT_POINT => "point",
      SEGMENT_APPENDIX => "appendix",
    }.freeze

    SEGMENT_DEPTH = {
      SEGMENT_PART => 1,
      SEGMENT_CHAPTER => 2,
      SEGMENT_SECTION => 3,
      SEGMENT_ARTICLE => 4,
      SEGMENT_CLAUSE => 5,
      SEGMENT_POINT => 6,
      SEGMENT_APPENDIX => 1,
    }.freeze

    YEAR_PATTERN = /\A(?:19\d{2}|20\d{2}|21\d{2})\z/
    DOC_NUMBER_SLUG_PATTERN = /\A[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?\z/
    NODE_SEGMENT_PATTERN = /\A(part|ch|sec|art|cl|pt|app)-([a-z0-9]+(?:-[a-z0-9]+)*)\z/
    VBHN_URI_PREFIX_PATTERN = %r{\Avn/vbhn/}i
    VBHN_DOC_NUMBER_PATTERN = %r{(?:\A|[/\s-])vbhn(?:[/\s-]|\z)}i
    CASE_LAW_SLUG_PATTERN = /\A[a-z0-9]+(?:-[a-z0-9]+)*\z/
    CURATED_TEMPLATE_ID_PATTERN = /\Acurated:[a-z0-9]+(?:-[a-z0-9]+)*\z/
    STANDARD_TEMPLATE_ID_PATTERN = /\A(?:proc|app):[A-Za-z0-9][A-Za-z0-9._-]{0,190}\z/
    DOCX_DOWNLOAD_PATH_PATTERN = %r{\A/v1/law/templates/curated:[a-z0-9]+(?:-[a-z0-9]+)*/docx\z}
    DNS_LABEL_PATTERN = /\A[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\z/
    HS_INPUT_CHARS_PATTERN = /\A[0-9. \t]+\z/
    HS_CODE_PATTERN = /\A(?:[0-9]{2}|[0-9]{4}|[0-9]{6}|[0-9]{8})\z/
    HS_CHAPTER_PATTERN = /\A[0-9]{2}\z/
    PROCEDURE_CODE_PATTERN = /\A[A-Za-z0-9][A-Za-z0-9._-]{0,199}\z/
    ASCII_CTRL_PATTERN = /[\x00-\x1F\x7F]/

    # UTF-8 precomposed Latin / Vietnamese character folding map (zero external deps).
    LATIN_FOLD_MAP = {
      "đ" => "d", "Đ" => "d",
      "á" => "a", "à" => "a", "ả" => "a", "ã" => "a", "ạ" => "a",
      "ă" => "a", "ắ" => "a", "ằ" => "a", "ẳ" => "a", "ẵ" => "a", "ặ" => "a",
      "â" => "a", "ấ" => "a", "ầ" => "a", "ẩ" => "a", "ẫ" => "a", "ậ" => "a",
      "ä" => "a", "å" => "a",
      "Á" => "a", "À" => "a", "Ả" => "a", "Ã" => "a", "Ạ" => "a",
      "Ă" => "a", "Ắ" => "a", "Ằ" => "a", "Ẳ" => "a", "Ẵ" => "a", "Ặ" => "a",
      "Â" => "a", "Ấ" => "a", "Ầ" => "a", "Ẩ" => "a", "Ẫ" => "a", "Ậ" => "a",
      "Ä" => "a", "Å" => "a",
      "é" => "e", "è" => "e", "ẻ" => "e", "ẽ" => "e", "ẹ" => "e",
      "ê" => "e", "ế" => "e", "ề" => "e", "ể" => "e", "ễ" => "e", "ệ" => "e",
      "ë" => "e",
      "É" => "e", "È" => "e", "Ẻ" => "e", "Ẽ" => "e", "Ẹ" => "e",
      "Ê" => "e", "Ế" => "e", "Ề" => "e", "Ể" => "e", "Ễ" => "e", "Ệ" => "e",
      "Ë" => "e",
      "í" => "i", "ì" => "i", "ỉ" => "i", "ĩ" => "i", "ị" => "i", "î" => "i", "ï" => "i",
      "Í" => "i", "Ì" => "i", "Ỉ" => "i", "Ĩ" => "i", "Ị" => "i", "Î" => "i", "Ï" => "i",
      "ó" => "o", "ò" => "o", "ỏ" => "o", "õ" => "o", "ọ" => "o",
      "ô" => "o", "ố" => "o", "ồ" => "o", "ổ" => "o", "ỗ" => "o", "ộ" => "o",
      "ơ" => "o", "ớ" => "o", "ờ" => "o", "ở" => "o", "ỡ" => "o", "ợ" => "o",
      "ö" => "o", "ø" => "o",
      "Ó" => "o", "Ò" => "o", "Ỏ" => "o", "Õ" => "o", "Ọ" => "o",
      "Ô" => "o", "Ố" => "o", "Ồ" => "o", "Ổ" => "o", "Ỗ" => "o", "Ộ" => "o",
      "Ơ" => "o", "Ớ" => "o", "Ờ" => "o", "Ở" => "o", "Ỡ" => "o", "Ợ" => "o",
      "Ö" => "o", "Ø" => "o",
      "ú" => "u", "ù" => "u", "ủ" => "u", "ũ" => "u", "ụ" => "u",
      "ư" => "u", "ứ" => "u", "ừ" => "u", "ử" => "u", "ữ" => "u", "ự" => "u",
      "û" => "u", "ü" => "u",
      "Ú" => "u", "Ù" => "u", "Ủ" => "u", "Ũ" => "u", "Ụ" => "u",
      "Ư" => "u", "Ứ" => "u", "Ừ" => "u", "Ử" => "u", "Ữ" => "u", "Ự" => "u",
      "Û" => "u", "Ü" => "u",
      "ý" => "y", "ỳ" => "y", "ỷ" => "y", "ỹ" => "y", "ỵ" => "y", "ÿ" => "y",
      "Ý" => "y", "Ỳ" => "y", "Ỷ" => "y", "Ỹ" => "y", "Ỵ" => "y", "Ÿ" => "y",
      "ç" => "c", "Ç" => "c",
      "ñ" => "n", "Ñ" => "n",
    }.freeze

    LATIN_FOLD_PATTERN = Regexp.union(LATIN_FOLD_MAP.keys)

    module_function

    # Normalize a raw Vietnamese legal document number (e.g. "123/2020/NĐ-CP")
    # into a canonical lowercase ASCII hyphenated slug ("123-2020-nd-cp").
    def normalize_doc_number(raw_number)
      str = raw_number.to_s
      stripped = str.unicode_normalize(:nfd).gsub(/\p{Mn}+/, "")
      folded = stripped.gsub(LATIN_FOLD_PATTERN, LATIN_FOLD_MAP)
      folded.downcase.gsub(/[^a-z0-9]+/, "-").gsub(/\A-+|-+\z/, "")
    end

    # Parse and validate a Canonical Vietnamese Legal URI:
    # `vn/{doc_type}/{year}/{normalized_number}[/segments...]`
    # Returns nil if invalid.
    def parse_canonical_uri(uri)
      return nil unless uri.is_a?(String)

      len = uri.bytesize
      return nil if len < 8 || len > 256
      return nil if uri != uri.strip || uri.include?("..") || uri.include?("//") || uri.include?("\\")

      parts = uri.split("/", -1)
      return nil if parts.length < 4

      country, doc_type, raw_year, normalized_number = parts[0], parts[1], parts[2], parts[3]
      return nil unless country == "vn"
      return nil unless Constants::DOC_TYPES.include?(doc_type)
      return nil unless YEAR_PATTERN.match?(raw_year)
      return nil unless DOC_NUMBER_SLUG_PATTERN.match?(normalized_number)

      segments = []
      last_depth = 0
      parts[4..].each do |raw_seg|
        match = NODE_SEGMENT_PATTERN.match(raw_seg)
        return nil unless match

        prefix = match[1]
        id = match[2]
        depth = SEGMENT_DEPTH[prefix]
        return nil if depth <= last_depth

        last_depth = depth
        segments << { prefix: prefix, id: id }
      end

      doc_uri = "vn/#{doc_type}/#{raw_year}/#{normalized_number}"
      last_seg = segments.last
      node_type = last_seg ? SEGMENT_TO_NODE_TYPE[last_seg[:prefix]] : "document"

      {
        raw: uri,
        country: "vn",
        doc_type: doc_type,
        year: raw_year.to_i,
        normalized_number: normalized_number,
        doc_uri: doc_uri,
        segments: segments,
        node_type: node_type,
        is_document_uri: segments.empty?,
      }
    end

    # Validate a Canonical document or structural node URI and raise ArgumentError on failure.
    def validate_canonical_uri!(uri)
      raise ArgumentError, "Invalid Canonical Legal URI: #{uri}" if parse_canonical_uri(uri).nil?
    end

    def valid_canonical_uri?(uri)
      !parse_canonical_uri(uri).nil?
    end

    alias is_valid_canonical_uri valid_canonical_uri?
    module_function :is_valid_canonical_uri

    def valid_document_uri?(uri)
      parsed = parse_canonical_uri(uri)
      !parsed.nil? && parsed[:is_document_uri]
    end

    alias is_valid_document_uri valid_document_uri?
    module_function :is_valid_document_uri

    def valid_node_uri?(uri)
      valid_canonical_uri?(uri)
    end

    alias is_valid_node_uri valid_node_uri?
    module_function :is_valid_node_uri

    # Extract the parent document URI (`vn/{doc_type}/{year}/{normalized_number}`) from any valid URI.
    def extract_document_uri(uri)
      parsed = parse_canonical_uri(uri)
      raise ArgumentError, "Invalid Canonical Legal URI: #{uri}" if parsed.nil?

      parsed[:doc_uri]
    end

    # Construct and validate a Canonical document URI from its components.
    def build_document_uri(doc_type, year, normalized_number)
      clean_type = doc_type.to_s.strip.downcase
      clean_year = year.to_s.strip
      clean_number = normalized_number.to_s.strip.downcase
      candidate = "vn/#{clean_type}/#{clean_year}/#{clean_number}"
      parsed = parse_canonical_uri(candidate)
      if parsed.nil? || !parsed[:is_document_uri]
        raise ArgumentError, "Invalid Canonical Document URI components: #{candidate}"
      end

      parsed[:doc_uri]
    end

    # Construct and validate a structural node URI under a Canonical document URI.
    def build_node_uri(doc_uri, segments)
      parsed_doc = parse_canonical_uri(doc_uri)
      if parsed_doc.nil? || !parsed_doc[:is_document_uri]
        raise ArgumentError, "Invalid Canonical Document URI: #{doc_uri}"
      end
      return parsed_doc[:doc_uri] if segments.nil? || segments.empty?

      parts = segments.map do |seg|
        prefix = (seg[:prefix] || seg["prefix"]).to_s.strip.downcase
        id = (seg[:id] || seg["id"]).to_s.strip.downcase
        "#{prefix}-#{id}"
      end

      candidate = "#{parsed_doc[:doc_uri]}/#{parts.join("/")}"
      parsed = parse_canonical_uri(candidate)
      raise ArgumentError, "Invalid Canonical Node URI: #{candidate}" if parsed.nil?

      parsed[:raw]
    end

    # Report whether `doc_uri` or `doc_number` refers to a Vietnamese consolidated
    # legal document (Văn bản hợp nhất / VBHN), which is a non-operative editorial reference.
    def is_consolidated_legal_doc_ref(doc_uri = nil, doc_number = nil)
      if doc_uri.is_a?(String)
        trimmed_uri = doc_uri.strip
        unless trimmed_uri.empty?
          return true if VBHN_URI_PREFIX_PATTERN.match?(trimmed_uri)

          parsed = parse_canonical_uri(trimmed_uri)
          return true if parsed && parsed[:doc_type] == "vbhn"
        end
      end

      if doc_number.is_a?(String)
        trimmed_number = doc_number.strip
        return true if !trimmed_number.empty? && VBHN_DOC_NUMBER_PATTERN.match?(trimmed_number)
      end

      false
    end

    alias consolidated_legal_doc_ref? is_consolidated_legal_doc_ref
    module_function :consolidated_legal_doc_ref?

    # Validate a Supreme Court Precedent (Án lệ) slug (1..160 lowercase kebab-case ASCII chars).
    def valid_case_law_slug?(slug)
      return false unless slug.is_a?(String)

      trimmed = slug.strip
      return false if trimmed.bytesize < 1 || trimmed.bytesize > 160

      CASE_LAW_SLUG_PATTERN.match?(trimmed)
    end

    # Validate a Curated Contract Template ID (`curated:<slug>`, 9..128 chars).
    def valid_curated_template_id?(id)
      return false unless id.is_a?(String)

      trimmed = id.strip
      return false if trimmed.bytesize < 9 || trimmed.bytesize > 128

      CURATED_TEMPLATE_ID_PATTERN.match?(trimmed)
    end

    # Validate an Official or Curated Legal Template ID (`proc:...`, `app:...`, or `curated:...`).
    def valid_template_id?(id)
      return false unless id.is_a?(String)

      trimmed = id.strip
      return true if valid_curated_template_id?(trimmed)
      return false if trimmed.bytesize < 5 || trimmed.bytesize > 200

      STANDARD_TEMPLATE_ID_PATTERN.match?(trimmed)
    end

    # Validate a Curated Contract Template `.docx` download path.
    def valid_docx_download_path?(path)
      return false unless path.is_a?(String)
      return false if path.empty? || path.bytesize > 160

      DOCX_DOWNLOAD_PATH_PATTERN.match?(path)
    end

    # Validate and normalize an official Vietnamese government template download URL.
    # Requires HTTPS, max 2048 bytes, no control chars/whitespace, no userinfo,
    # default port (empty or 443), and host matching `*.gov.vn`, `vbpl.vn`, or `quochoi.vn`.
    def sanitize_official_gov_download_url(raw)
      return nil unless raw.is_a?(String)
      return nil if ASCII_CTRL_PATTERN.match?(raw)

      trimmed = raw.gsub(/\A +| +\z/, "")
      return nil if trimmed.empty? || trimmed.bytesize > 2048
      return nil if /\s/.match?(trimmed)

      scheme_idx = trimmed.index("://")
      return nil unless scheme_idx

      scheme = trimmed[0, scheme_idx].downcase
      return nil unless scheme == "https"

      after_scheme = trimmed[(scheme_idx + 3)..]
      sep_idx = after_scheme.index(/[\/?#]/) || after_scheme.length
      authority = after_scheme[0, sep_idx]
      rest = after_scheme[sep_idx..]

      return nil if authority.empty? || authority.include?("@") || authority.end_with?(":")

      parsed = begin
        URI.parse(trimmed)
      rescue URI::InvalidURIError
        return nil
      end
      return nil if parsed.userinfo

      host_raw = authority
      if authority.include?(":")
        colon_parts = authority.split(":", -1)
        return nil unless colon_parts.length == 2 && colon_parts[1] == "443"

        host_raw = colon_parts[0]
      elsif parsed.port && parsed.port != 443
        return nil
      end

      host = host_raw.downcase
      return nil unless allowed_official_gov_host?(host)

      normalized = "https://#{host}#{rest}"
      return nil if normalized.bytesize > 2048

      normalized
    end

    def allowed_official_gov_host?(host)
      return false if host.empty? || host.bytesize > 253 || host.start_with?(".") || host.end_with?(".")

      labels = host.split(".", -1)
      return false if labels.length < 2
      return false unless labels.all? { |label| DNS_LABEL_PATTERN.match?(label) }

      return true if host == "vbpl.vn" || host.end_with?(".vbpl.vn")
      return true if host == "quochoi.vn" || host.end_with?(".quochoi.vn")
      return true if host.end_with?(".gov.vn") && host.bytesize > ".gov.vn".bytesize

      false
    end

    # Trim and normalize a raw Vietnam HS code input into a 2, 4, 6, or 8 ASCII-digit code.
    def normalize_hs_code_input(raw)
      return nil unless raw.is_a?(String)
      return nil if raw.empty? || raw.include?("..")
      return nil unless HS_INPUT_CHARS_PATTERN.match?(raw)

      normalized = raw.delete(". \t")
      return nil unless HS_CODE_PATTERN.match?(normalized)

      normalized
    end

    def hs_fta_regime?(regime)
      regime.is_a?(String) && Constants::HS_FTA_REGIMES.include?(regime)
    end

    def valid_hs_code?(code)
      code.is_a?(String) && HS_CODE_PATTERN.match?(code)
    end

    def valid_hs_chapter?(chapter)
      chapter.is_a?(String) && HS_CHAPTER_PATTERN.match?(chapter)
    end

    # Report whether `raw` is a strict `https://` source URL (max 2048 bytes, valid host,
    # no control chars/whitespace, no embedded credentials).
    def safe_hs_source_url?(raw)
      return false unless raw.is_a?(String)
      return false if raw.empty? || raw.bytesize > 2048
      return false if ASCII_CTRL_PATTERN.match?(raw)

      trimmed = raw.gsub(/\A +| +\z/, "")
      return false if trimmed.empty? || trimmed.bytesize > 2048
      return false if /\s/.match?(trimmed)

      scheme_idx = trimmed.index("://")
      return false unless scheme_idx
      return false unless trimmed[0, scheme_idx].downcase == "https"

      after_scheme = trimmed[(scheme_idx + 3)..]
      sep_idx = after_scheme.index(/[\/?#]/) || after_scheme.length
      authority = after_scheme[0, sep_idx]
      return false if authority.empty? || authority.include?("@") || authority.end_with?(":")

      parsed = begin
        URI.parse(trimmed)
      rescue URI::InvalidURIError
        return false
      end
      return false if parsed.userinfo
      return false if parsed.host.nil? || parsed.host.empty?
      return false if parsed.port && (parsed.port < 1 || parsed.port > 65_535)

      true
    end

    # Validate a DVCQG administrative procedure code or slug (1..200 ASCII chars, no "..").
    def valid_procedure_code_or_slug?(raw)
      return false unless raw.is_a?(String)

      trimmed = raw.strip
      return false if trimmed.bytesize < 1 || trimmed.bytesize > 200
      return false if trimmed.include?("..")

      PROCEDURE_CODE_PATTERN.match?(trimmed)
    end

    # Report whether `raw` is a strict canonical DVCQG source URL starting with
    # `https://dichvucong.gov.vn/`.
    def valid_dvcqg_source_url?(raw)
      return false unless raw.is_a?(String)
      return false if raw.empty? || raw.bytesize > 2048
      return false if ASCII_CTRL_PATTERN.match?(raw)
      return false if /\s/.match?(raw)
      return false unless raw.start_with?(Constants::DVCQG_SOURCE_URL_PREFIX)

      parsed = begin
        URI.parse(raw)
      rescue URI::InvalidURIError
        return false
      end
      return false if parsed.userinfo
      return false if raw.start_with?("https://dichvucong.gov.vn:")

      parsed.scheme == "https" && parsed.host == "dichvucong.gov.vn"
    end
  end
end
