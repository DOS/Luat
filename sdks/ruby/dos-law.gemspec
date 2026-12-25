# frozen_string_literal: true

require_relative "lib/dos_law/version"

Gem::Specification.new do |spec|
  spec.name = "dos-law"
  spec.version = DosLaw::VERSION
  spec.authors = ["DOS.AI Engineering"]
  spec.email = ["engineering@dos.ai"]

  spec.summary = "Zero-dependency Ruby 3.2+ SDK for the DOS Legal Core API (Luat.app)"
  spec.description = <<~DESC.strip
    Official zero-dependency Ruby 3.2+ SDK (Apache-2.0) for the DOS Legal Core REST v1 API
    (https://api.dos.ai/v1/law) and Streamable HTTP MCP 2025-03-26 endpoint
    (https://api.dos.ai/mcp/law), including Canonical ELI/AKN URI helpers, Vietnam MST tax code
    validation, and constant-time HMAC-SHA256 Legal Watch webhook verification.
  DESC
  spec.homepage = "https://luat.app"
  spec.license = "Apache-2.0"
  spec.required_ruby_version = ">= 3.2.0"

  spec.metadata = {
    "homepage_uri" => "https://luat.app",
    "source_code_uri" => "https://github.com/DOS/Luat/tree/main/sdks/ruby",
    "changelog_uri" => "https://github.com/DOS/Luat/blob/main/CHANGELOG.md",
    "bug_tracker_uri" => "https://github.com/DOS/Luat/issues",
    "documentation_uri" => "https://luat.app/api-mcp",
    "rubygems_mfa_required" => "true",
  }

  spec.files = Dir.chdir(__dir__) do
    Dir["lib/**/*.rb", "README.md", "README.vi.md"].sort
  end
  spec.require_paths = ["lib"]
end
