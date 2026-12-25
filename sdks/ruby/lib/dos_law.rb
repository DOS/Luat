# frozen_string_literal: true

require_relative "dos_law/version"
require_relative "dos_law/constants"
require_relative "dos_law/errors"
require_relative "dos_law/tax_code"
require_relative "dos_law/uri"
require_relative "dos_law/webhooks"
require_relative "dos_law/http_transport"
require_relative "dos_law/client"
require_relative "dos_law/mcp_client"

module DosLaw
  include Constants
end
