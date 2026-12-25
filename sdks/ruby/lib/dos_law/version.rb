# frozen_string_literal: true

module DosLaw
  VERSION = "0.50.0"
  SDK_VERSION = VERSION

  DEFAULT_BASE_URL = "https://api.dos.ai/v1/law"
  DEFAULT_MCP_URL = "https://api.dos.ai/mcp/law"
  DEFAULT_MCP_ENDPOINT = DEFAULT_MCP_URL
  MCP_PROTOCOL_VERSION = "2025-03-26"
  DEFAULT_USER_AGENT = "dos-law-ruby/#{VERSION}"
end
