# frozen_string_literal: true

# Apache-2.0 — DOS Legal Core Ruby on Rails & Rack Enterprise Starter

module DosLawRails
  VERSION = "0.52.0"
  LICENSE = "Apache-2.0"
  USER_AGENT = "dos-law-ruby-rails-starter/#{VERSION}"

  BILINGUAL_DISCLAIMER_EN =
    "Not legal or tax advice. For general Vietnamese legal and compliance reference only — " \
    "always verify supplier tax status and e-invoices on https://hoadondientu.gdt.gov.vn/ " \
    "and Administrative Procedures (TTHC) on https://dichvucong.gov.vn/, and consult a " \
    "licensed lawyer or certified tax adviser before making binding decisions."

  BILINGUAL_DISCLAIMER_VI =
    "Không phải tư vấn pháp lý hoặc thuế. Thông tin chỉ mang tính tham khảo tuân thủ pháp luật " \
    "Việt Nam — luôn đối chiếu trực tiếp tình trạng MST và hóa đơn điện tử trên " \
    "https://hoadondientu.gdt.gov.vn/ cùng Thủ tục hành chính (TTHC) trên " \
    "https://dichvucong.gov.vn/, đồng thời tham khảo luật sư hoặc chuyên gia thuế trước khi " \
    "ra quyết định có giá trị ràng buộc."

  BILINGUAL_DISCLAIMER = {
    "en" => BILINGUAL_DISCLAIMER_EN,
    "vi" => BILINGUAL_DISCLAIMER_VI
  }.freeze
end
