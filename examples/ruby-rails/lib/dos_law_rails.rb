# frozen_string_literal: true

# Apache-2.0 — DOS Legal Core Ruby on Rails & Rack Enterprise Starter
# Zero external gem dependencies (pure Ruby 3.2+ stdlib).

require_relative "dos_law_rails/version"
require_relative "dos_law_rails/security"
require_relative "dos_law_rails/webhook_replay_cache"
require_relative "dos_law_rails/webhook_verifier"
require_relative "dos_law_rails/compliance_guard"
require_relative "dos_law_rails/rack_webhook_middleware"
require_relative "dos_law_rails/demo_server"

module DosLawRails
  class << self
    attr_accessor :compliance_guard, :replay_cache, :api_base_url, :webhook_handler
  end
end
