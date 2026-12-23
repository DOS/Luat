/**
 * Browser- and CSP-safe ESM export of `vn-corporate-tech-game.json`.
 * Served under `script-src 'self'` without requiring JSON import attributes or `connect-src 'self'`.
 * Verified for deep equality against `vn-corporate-tech-game.json` in `test/playbook.test.mjs`.
 *
 * @license Apache-2.0
 */

export const VN_CORPORATE_TECH_GAME_PLAYBOOK = {
  "$schema": "./playbook.schema.json",
  "schema_version": "1.0.0",
  "id": "vn-corporate-tech-game",
  "version": "1.0.0",
  "name": {
    "vi": "Playbook Pháp chế Doanh nghiệp VN — Tech, Game & Fintech",
    "en": "Vietnam Corporate Legal Playbook — Tech, Game & Fintech"
  },
  "description": {
    "vi": "Bộ quy tắc rà soát điều khoản hợp đồng offline và danh mục đề xuất sửa đổi (redline) song ngữ Việt-Anh cho đội ngũ pháp chế doanh nghiệp: NDA, SaaS, Cấp phép xuyên biên giới & Phát hành Game, Thuế nhà thầu (FCT), Bảo vệ dữ liệu cá nhân (Luật 91/2025/QH15 & NĐ 356/2025/NĐ-CP), Sở hữu trí tuệ và Luật áp dụng / Trọng tài.",
    "en": "Offline declarative contract-screening ruleset and bilingual EN/VI redline checklist for Vietnam corporate legal teams covering NDA, SaaS, Cross-border Licensing & Game Publishing, Foreign Contractor Withholding Tax (FCT), PDPA (Law 91/2025/QH15 & Decree 356/2025/ND-CP), IP Ownership, and Governing Law / Arbitration."
  },
  "disclaimers": {
    "vi": "Playbook rà soát hợp đồng và gợi ý redline chỉ mang tính tham khảo tự động, KHÔNG phải tư vấn pháp lý, tư vấn thuế hay tư vấn chuyên môn. Mọi số hiệu văn bản pháp luật cần được xác minh hiệu lực hiện hành qua DOS Legal API (/citations/verify, /effectiveness) và đối chiếu với luật sư có thẩm quyền trước khi ký kết.",
    "en": "Playbook clause screening and redline suggestions are automated informational references only and do NOT constitute legal, tax, or professional advice. Always verify cited Vietnamese statutes via DOS Legal API (/citations/verify, /effectiveness) and consult qualified legal/tax counsel before executing contracts."
  },
  "categories": [
    "nda",
    "saas",
    "cross_border_licensing",
    "fct_tax",
    "pdpa",
    "ip_ownership",
    "governing_law_arbitration"
  ],
  "rules": [
    {
      "id": "nda-perpetual-or-missing-return",
      "category": "nda",
      "severity": "medium",
      "mode": "missing_safeguard",
      "title": {
        "vi": "NDA: Thiếu nghĩa vụ hoàn trả hoặc tiêu hủy thông tin mật khi chấm dứt",
        "en": "NDA: Missing return or secure destruction obligation for Confidential Information"
      },
      "match": {
        "any_phrases": [
          "confidential information",
          "non-disclosure",
          "thông tin mật",
          "bảo mật thông tin",
          "thỏa thuận bảo mật"
        ],
        "unless_any_phrases": [
          "return or destroy",
          "return or securely destroy",
          "return and destroy",
          "return and securely destroy",
          "destroy all copies",
          "hoàn trả hoặc tiêu hủy",
          "hoàn trả hoặc tiêu hủy an toàn",
          "hoàn trả và tiêu hủy",
          "trả lại hoặc tiêu hủy",
          "trả lại và tiêu hủy",
          "tiêu hủy toàn bộ bản sao",
          "xóa bỏ toàn bộ thông tin mật"
        ],
        "unless_clause_all_groups": [
          [
            "return",
            "returned",
            "hoàn trả",
            "trả lại"
          ],
          [
            "destroy",
            "destroyed",
            "delete",
            "deleted",
            "erased",
            "tiêu hủy",
            "xóa"
          ],
          [
            "confidential information",
            "thông tin mật"
          ]
        ]
      },
      "risk_summary": {
        "vi": "Điều khoản bảo mật chưa quy định nghĩa vụ hoàn trả hoặc tiêu hủy bản sao thông tin mật (kèm xác nhận bằng văn bản) khi chấm dứt hợp đồng, làm tăng rủi ro rò rỉ dữ liệu kỹ thuật và mã nguồn.",
        "en": "The confidentiality clause lacks an explicit obligation to return or securely destroy all copies of Confidential Information (with written certification) upon termination, leaving technical assets and source code exposed."
      },
      "redline_suggestion": {
        "vi": "Bổ sung: \"Trong vòng 15 ngày kể từ khi chấm dứt Hợp đồng hoặc theo yêu cầu bằng văn bản của Bên Tiết Lộ, Bên Tiếp Nhận phải hoàn trả hoặc tiêu hủy an toàn toàn bộ Thông Tin Mật (bao gồm mọi bản sao điện tử) và gửi văn bản xác nhận, ngoại trừ bản sao lưu tự động theo quy định pháp luật. Nghĩa vụ bảo mật có hiệu lực 03 năm sau khi chấm dứt (riêng bí mật kinh doanh bảo mật chừng nào còn là bí mật kinh doanh).\"",
        "en": "Add: \"Within fifteen (15) days of termination or Disclosing Party's written request, Receiving Party shall promptly return or securely destroy all Confidential Information (including electronic copies) and certify compliance in writing, excluding routine archival backups retained solely for legal compliance. Confidentiality obligations survive for three (3) years post-termination (and for trade secrets, for so long as they remain trade secrets under applicable law).\""
      },
      "checklist": {
        "vi": [
          "Xác định rõ nghĩa vụ bảo mật song phương (mutual) thay vì một chiều nếu hai bên cùng chia sẻ dữ liệu kỹ thuật.",
          "Tách riêng thời hạn bảo mật thông tin thường (2–5 năm) với bí mật kinh doanh.",
          "Yêu cầu hoàn trả hoặc tiêu hủy kèm văn bản xác nhận khi chấm dứt."
        ],
        "en": [
          "Confirm whether confidentiality is mutual rather than one-sided when both parties exchange technical materials.",
          "Separate general confidentiality survival (2–5 years) from statutory trade-secret protection.",
          "Include return/destruction within 15 days plus written certification upon termination."
        ]
      },
      "statutory_refs": [
        {
          "doc_number": "91/2015/QH13",
          "article": "Điều 387",
          "canonical_uri": "vn/bl/2015/91-2015-qh13",
          "note": {
            "vi": "Bộ luật Dân sự 2015 — Nghĩa vụ bảo mật thông tin trong giao kết hợp đồng (xác minh hiệu lực qua API).",
            "en": "Civil Code 2015 — Confidentiality obligations during contract formation (verify via API)."
          }
        }
      ]
    },
    {
      "id": "nda-missing-standard-exclusions",
      "category": "nda",
      "severity": "medium",
      "mode": "missing_safeguard",
      "title": {
        "vi": "NDA: Thiếu các trường hợp loại trừ bảo mật tiêu chuẩn & tiết lộ theo yêu cầu cơ quan nhà nước",
        "en": "NDA: Missing standard confidentiality exclusions & compelled legal disclosure carve-out"
      },
      "match": {
        "any_phrases": [
          "confidential information",
          "non-disclosure",
          "thông tin mật",
          "nghĩa vụ bảo mật",
          "thỏa thuận bảo mật"
        ],
        "unless_any_phrases": [
          "public domain",
          "publicly available",
          "publicly known",
          "generally available to the public",
          "independently developed",
          "developed independently",
          "required by law to be disclosed",
          "compelled by law",
          "required by court order",
          "required by a court order",
          "pursuant to a court order",
          "compelled by court order",
          "compelled by law or court order",
          "phổ biến công khai",
          "công bố công khai",
          "độc lập phát triển",
          "phát triển độc lập",
          "tiết lộ theo yêu cầu của cơ quan nhà nước",
          "ngoại trừ thông tin đã công khai"
        ],
        "allow_exclusion_safeguard": true
      },
      "risk_summary": {
        "vi": "Không có điều khoản loại trừ tiêu chuẩn khiến Bên Tiếp Nhận có nguy cơ vi phạm hợp đồng ngay cả khi thông tin đã công khai hợp pháp hoặc buộc phải cung cấp theo yêu cầu của tòa án/cơ quan quản lý.",
        "en": "Omitting standard carve-outs exposes the Receiving Party to breach even when information is lawfully public, independently developed, or compelled by a court or regulatory authority."
      },
      "redline_suggestion": {
        "vi": "Bổ sung: \"Thông Tin Mật không bao gồm thông tin: (a) đã phổ biến công khai không do lỗi vi phạm của Bên Tiếp Nhận; (b) đã được Bên Tiếp Nhận biết hợp pháp trước khi tiết lộ; (c) do Bên Tiếp Nhận độc lập phát triển không sử dụng Thông Tin Mật; hoặc (d) phải tiết lộ theo quy định pháp luật hoặc lệnh của cơ quan nhà nước có thẩm quyền (với thông báo trước cho Bên Tiết Lộ trong phạm vi pháp luật cho phép).\"",
        "en": "Add: \"Confidential Information excludes information that: (a) is or becomes publicly available without breach by Receiving Party; (b) was lawfully known prior to disclosure; (c) is independently developed without reference to Confidential Information; or (d) is required to be disclosed by law or court/regulatory order, provided Receiving Party gives prompt prior written notice to the extent legally permitted.\""
      },
      "checklist": {
        "vi": [
          "Bổ sung đủ 4 ngoại lệ tiêu chuẩn (công khai, đã biết trước, tự phát triển độc lập, bên thứ ba hợp pháp).",
          "Thêm cơ chế thông báo trước khi phải tiết lộ theo yêu cầu cơ quan nhà nước."
        ],
        "en": [
          "Include all four standard carve-outs (public domain, prior knowledge, independent development, lawful third-party receipt).",
          "Add prior-notice and minimum-disclosure requirement for legally compelled disclosures."
        ]
      },
      "statutory_refs": [
        {
          "doc_number": "91/2015/QH13",
          "article": "Điều 387",
          "canonical_uri": "vn/bl/2015/91-2015-qh13",
          "note": {
            "vi": "Bộ luật Dân sự 2015 — Tham chiếu khung nghĩa vụ bảo mật (cần xác minh qua API).",
            "en": "Civil Code 2015 — Baseline confidentiality duties (verify via API)."
          }
        }
      ]
    },
    {
      "id": "saas-unlimited-liability",
      "category": "saas",
      "severity": "high",
      "mode": "risk_pattern",
      "title": {
        "vi": "SaaS: Trách nhiệm bồi thường không giới hạn hoặc bao gồm thiệt hại gián tiếp",
        "en": "SaaS: Unlimited liability or uncapped consequential/indirect damages exposure"
      },
      "match": {
        "any_phrases": [
          "unlimited liability",
          "uncapped liability",
          "liability shall be unlimited",
          "liability is unlimited",
          "no cap on liability",
          "without limitation of liability",
          "all indirect and consequential damages",
          "trách nhiệm không giới hạn",
          "trách nhiệm bồi thường không giới hạn",
          "không giới hạn trách nhiệm",
          "bồi thường không giới hạn",
          "trách nhiệm là không giới hạn",
          "bồi thường là không giới hạn",
          "của bên b là không giới hạn",
          "của bên a là không giới hạn",
          "của bên b không giới hạn",
          "của bên a không giới hạn",
          "bồi thường toàn bộ thiệt hại gián tiếp",
          "không giới hạn mức bồi thường"
        ],
        "trigger_clause_all_groups": [
          [
            "liability",
            "trách nhiệm",
            "bồi thường"
          ],
          [
            "shall be unlimited",
            "is unlimited",
            "be unlimited",
            "shall be uncapped",
            "is uncapped",
            "be uncapped",
            "shall not be limited",
            "is not limited",
            "shall not be capped",
            "is not capped",
            "là không giới hạn",
            "không bị giới hạn",
            "không giới hạn"
          ]
        ],
        "unless_any_phrases": [
          "aggregate liability shall not exceed",
          "total liability shall not exceed",
          "liability is capped at",
          "tổng trách nhiệm bồi thường không vượt quá",
          "giới hạn trách nhiệm tối đa bằng"
        ],
        "party_scoped_safeguard": true
      },
      "risk_summary": {
        "vi": "Điều khoản áp đặt trách nhiệm bồi thường không giới hạn hoặc yêu cầu bồi thường thiệt hại gián tiếp/mất lợi nhuận, vượt xa giá trị hợp đồng SaaS và rủi ro thương mại tiêu chuẩn.",
        "en": "The clause imposes unlimited liability or exposes a party to uncapped indirect/consequential damages and lost profits disproportionate to the SaaS contract value."
      },
      "redline_suggestion": {
        "vi": "Đề xuất sửa: \"Ngoại trừ các hành vi cố ý, gian lận hoặc nghĩa vụ không thể giới hạn theo pháp luật bắt buộc, tổng trách nhiệm bồi thường tích lũy của mỗi Bên theo Hợp đồng này không vượt quá tổng phí dịch vụ đã thanh toán trong 12 tháng liền kề trước sự kiện làm phát sinh khiếu nại, và không Bên nào chịu trách nhiệm đối với thiệt hại gián tiếp, thiệt hại mang tính hệ quả hoặc mất lợi nhuận.\"",
        "en": "Suggested redline: \"Except for willful misconduct, fraud, or liabilities that cannot be limited under mandatory law, each party's aggregate cumulative liability under this Agreement shall not exceed the total fees paid or payable in the twelve (12) months immediately preceding the event giving rise to the claim, and neither party shall be liable for indirect, incidental, special, or consequential damages or lost profits.\""
      },
      "checklist": {
        "vi": [
          "Đặt trần trách nhiệm (thường bằng 12 tháng phí dịch vụ).",
          "Loại trừ thiệt hại gián tiếp, thiệt hại hệ quả và mất lợi nhuận.",
          "Kiểm tra danh mục ngoại lệ siêu trần (super-cap) đối với vi phạm SHTT hoặc rò rỉ dữ liệu."
        ],
        "en": [
          "Cap aggregate liability (typically 12 months of fees paid/payable).",
          "Exclude indirect, incidental, special, and consequential damages and lost profits.",
          "Review whether IP indemnity or data breach warrants a separate bounded super-cap rather than uncapped liability."
        ]
      },
      "statutory_refs": [
        {
          "doc_number": "36/2005/QH11",
          "article": "Điều 302",
          "canonical_uri": "vn/luat/2005/36-2005-qh11",
          "note": {
            "vi": "Luật Thương mại 2005 — Bồi thường thiệt hại thực tế, trực tiếp (xác minh hiệu lực qua API).",
            "en": "Commercial Law 2005 — Compensation for actual, direct loss (verify via API)."
          }
        }
      ]
    },
    {
      "id": "saas-unilateral-terms-modification",
      "category": "saas",
      "severity": "medium",
      "mode": "risk_pattern",
      "title": {
        "vi": "SaaS: Quyền sửa đổi điều khoản hoặc thay đổi giá đơn phương không báo trước",
        "en": "SaaS: Unilateral amendment of terms or pricing without advance notice and mutual agreement"
      },
      "match": {
        "any_phrases": [
          "sole discretion without notice",
          "modify these terms at any time without notice",
          "unilaterally modify pricing",
          "đơn phương thay đổi giá",
          "sửa đổi điều khoản bất kỳ lúc nào mà không cần thông báo"
        ],
        "trigger_clause_all_groups": [
          [
            "modify",
            "change",
            "amend",
            "thay đổi",
            "điều chỉnh",
            "sửa đổi"
          ],
          [
            "terms",
            "pricing",
            "fees",
            "điều khoản",
            "giá",
            "phí"
          ],
          [
            "without notice",
            "without prior notice",
            "unilaterally",
            "đơn phương",
            "không cần thông báo"
          ]
        ],
        "unless_any_phrases": [
          "and mutual written agreement",
          "được hai bên xác nhận bằng văn bản",
          "sửa đổi theo thỏa thuận bằng văn bản của hai bên"
        ]
      },
      "risk_summary": {
        "vi": "Nhà cung cấp có quyền thay đổi giá hoặc điều khoản đơn phương mà không báo trước và không có sự đồng ý bằng văn bản, gây rủi ro ngân sách và bất ổn vận hành.",
        "en": "Unilateral pricing or terms modification without advance notice and mutual written agreement creates budget surprise and operational risk."
      },
      "redline_suggestion": {
        "vi": "Đề xuất sửa: \"Mọi thay đổi trọng yếu về điều khoản hoặc biểu phí chỉ có hiệu lực cho kỳ gia hạn tiếp theo sau khi thông báo bằng văn bản trước ít nhất 60 ngày và được hai Bên xác nhận bằng văn bản.\"",
        "en": "Suggested redline: \"Any material modification to terms or pricing shall apply only to subsequent renewal terms upon at least sixty (60) days' prior written notice and mutual written agreement.\""
      },
      "checklist": {
        "vi": [
          "Yêu cầu thông báo trước tối thiểu 30–60 ngày và quyền chấm dứt không phạt nếu tăng giá.",
          "Đặt trần tăng giá hàng năm (VD: tối đa 5% hoặc theo CPI) cho kỳ gia hạn."
        ],
        "en": [
          "Require at least 30–60 days' advance written notice and penalty-free termination right for adverse changes.",
          "Negotiate an annual renewal price cap (e.g., 5% or CPI)."
        ]
      },
      "statutory_refs": [
        {
          "doc_number": "91/2015/QH13",
          "article": "Điều 421",
          "canonical_uri": "vn/bl/2015/91-2015-qh13",
          "note": {
            "vi": "Bộ luật Dân sự 2015 — Sửa đổi hợp đồng theo thỏa thuận các bên (xác minh qua API).",
            "en": "Civil Code 2015 — Contract modification by mutual agreement (verify via API)."
          }
        }
      ]
    },
    {
      "id": "saas-auto-renewal",
      "category": "saas",
      "severity": "medium",
      "mode": "risk_pattern",
      "title": {
        "vi": "SaaS: Tự động gia hạn chu kỳ mới không có quyền từ chối gia hạn rõ ràng",
        "en": "SaaS: Silent auto-renewal without clear advance opt-out notice"
      },
      "match": {
        "any_phrases": [
          "automatically renew",
          "automatically renews",
          "automatically renewed",
          "automatically be renewed",
          "automatically extend",
          "automatically extends",
          "automatically extended",
          "automatically be extended",
          "renew automatically",
          "renews automatically",
          "renewed automatically",
          "extend automatically",
          "extends automatically",
          "extended automatically",
          "auto-renew",
          "auto-renews",
          "auto-renewed",
          "auto-renewal",
          "tự động gia hạn",
          "tự động được gia hạn",
          "gia hạn tự động"
        ],
        "unless_any_phrases": [
          "renew only by mutual written agreement",
          "shall not auto-renew",
          "không tự động gia hạn"
        ],
        "unless_clause_all_groups": [
          [
            "written notice",
            "notice",
            "notify",
            "notifies",
            "notified",
            "thông báo bằng văn bản",
            "thông báo"
          ],
          [
            "non-renewal",
            "opt out",
            "opt-out",
            "not to renew",
            "notice of termination",
            "unless terminated",
            "termination notice",
            "unless",
            "từ chối gia hạn",
            "không gia hạn",
            "không muốn gia hạn",
            "không có nhu cầu gia hạn",
            "không tiếp tục gia hạn",
            "thông báo chấm dứt",
            "chấm dứt hợp đồng",
            "trừ khi"
          ],
          [
            "30 days",
            "30 business days",
            "30 working days",
            "45 days",
            "45 business days",
            "60 days",
            "60 business days",
            "60 working days",
            "75 days",
            "90 days",
            "90 business days",
            "120 days",
            "180 days",
            "30 ngày",
            "30 ngày làm việc",
            "45 ngày",
            "45 ngày làm việc",
            "60 ngày",
            "60 ngày làm việc",
            "75 ngày",
            "90 ngày",
            "90 ngày làm việc",
            "120 ngày",
            "180 ngày",
            "1 month",
            "2 months",
            "3 months",
            "4 months",
            "5 months",
            "6 months",
            "1 tháng",
            "2 tháng",
            "3 tháng",
            "4 tháng",
            "5 tháng",
            "6 tháng"
          ]
        ]
      },
      "risk_summary": {
        "vi": "Điều khoản tự động gia hạn chu kỳ mới mà không có thời hạn thông báo từ chối gia hạn rõ ràng (tối thiểu 30–60 ngày), gây rủi ro khóa chặt nhà cung cấp (vendor lock-in) và phát sinh chi phí ngoài dự kiến.",
        "en": "Silent auto-renewal without a clear advance opt-out notice window (at least 30–60 days) creates vendor lock-in and unintended recurring commitment risk."
      },
      "redline_suggestion": {
        "vi": "Đề xuất sửa: \"Hợp đồng không tự động gia hạn, hoặc nếu tự động gia hạn thì Bên sử dụng có quyền gửi thông báo bằng văn bản từ chối gia hạn trước ít nhất 30 ngày so với ngày hết hạn mà không chịu bất kỳ phí phạt nào, và Nhà cung cấp phải gửi thông báo nhắc gia hạn trước ít nhất 45 ngày.\"",
        "en": "Suggested redline: \"This Agreement shall not auto-renew without Customer's written confirmation (or Customer may opt out of renewal by giving written notice of non-renewal at least thirty (30) days prior to expiry without penalty, following Provider's advance renewal reminder).\""
      },
      "checklist": {
        "vi": [
          "Yêu cầu thời hạn thông báo từ chối gia hạn rõ ràng (tối thiểu 30–60 ngày trước ngày hết hạn) và không áp dụng phí phạt khi không gia hạn.",
          "Yêu cầu nhà cung cấp gửi thông báo nhắc gia hạn bằng văn bản trước thời điểm chốt opt-out."
        ],
        "en": [
          "Require a clear advance opt-out notice window (at least 30–60 days prior to expiry) with zero non-renewal penalty.",
          "Require an advance written renewal reminder from the provider before the opt-out cutoff."
        ]
      },
      "statutory_refs": [
        {
          "doc_number": "91/2015/QH13",
          "article": "Điều 421",
          "canonical_uri": "vn/bl/2015/91-2015-qh13",
          "note": {
            "vi": "Bộ luật Dân sự 2015 — Sửa đổi hợp đồng theo thỏa thuận các bên (xác minh qua API).",
            "en": "Civil Code 2015 — Contract modification by mutual agreement (verify via API)."
          }
        }
      ]
    },
    {
      "id": "saas-missing-data-export",
      "category": "saas",
      "severity": "medium",
      "mode": "missing_safeguard",
      "title": {
        "vi": "SaaS: Thiếu điều khoản trích xuất & bàn giao dữ liệu khi chấm dứt hợp đồng",
        "en": "SaaS: Missing post-termination customer data export transition window"
      },
      "match": {
        "any_phrases": [
          "software as a service",
          "saas",
          "cloud service",
          "cloud services",
          "subscription service",
          "subscription services",
          "dịch vụ phần mềm",
          "dịch vụ điện toán đám mây"
        ],
        "unless_any_phrases": [
          "data export",
          "export all customer data",
          "transition assistance",
          "trích xuất dữ liệu",
          "trích xuất toàn bộ dữ liệu",
          "bàn giao dữ liệu"
        ]
      },
      "risk_summary": {
        "vi": "Hợp đồng SaaS/đám mây chưa quy định thời gian trích xuất dữ liệu khách hàng ở định dạng mở khi chấm dứt hợp đồng, gây rủi ro mất dữ liệu hoặc bị khóa chặt nhà cung cấp.",
        "en": "The SaaS/cloud contract omits a post-termination customer data export period in a standard machine-readable format, creating data-loss and vendor lock-in risk."
      },
      "redline_suggestion": {
        "vi": "Bổ sung: \"Trong vòng 30 ngày sau khi chấm dứt Hợp đồng vì bất kỳ lý do nào, Nhà cung cấp phải duy trì quyền trích xuất toàn bộ Dữ liệu Khách hàng ở định dạng chuẩn (CSV/JSON) mà không thu thêm phí trước khi xóa vĩnh viễn và xác nhận bằng văn bản.\"",
        "en": "Add: \"For thirty (30) days following termination for any reason, Provider shall enable Customer to export all Customer Data in a standard machine-readable format (CSV/JSON) at no additional charge prior to certified secure deletion.\""
      },
      "checklist": {
        "vi": [
          "Đảm bảo thời hạn trích xuất dữ liệu tối thiểu 30 ngày sau khi chấm dứt.",
          "Quy định định dạng xuất dữ liệu mở (CSV/JSON/SQL) và xác nhận xóa an toàn sau bàn giao."
        ],
        "en": [
          "Secure at least a 30-day post-termination data retrieval window.",
          "Specify machine-readable export format (CSV/JSON) and certified deletion afterward."
        ]
      },
      "statutory_refs": [
        {
          "doc_number": "91/2015/QH13",
          "article": "Điều 513",
          "canonical_uri": "vn/bl/2015/91-2015-qh13",
          "note": {
            "vi": "Bộ luật Dân sự 2015 — Hợp đồng dịch vụ (xác minh hiệu lực qua API).",
            "en": "Civil Code 2015 — Service contract framework (verify via API)."
          }
        }
      ]
    },
    {
      "id": "saas-missing-sla-remedies",
      "category": "saas",
      "severity": "medium",
      "mode": "missing_safeguard",
      "title": {
        "vi": "SaaS: Thiếu cam kết chất lượng dịch vụ (SLA uptime) & khấu trừ phí khi gián đoạn",
        "en": "SaaS: Missing SLA uptime commitment & service-credit / chronic-failure remedies"
      },
      "match": {
        "any_phrases": [
          "software as a service",
          "saas",
          "cloud service",
          "cloud services",
          "subscription service",
          "subscription services",
          "dịch vụ phần mềm",
          "dịch vụ điện toán đám mây"
        ],
        "unless_any_phrases": [
          "service level agreement",
          "uptime",
          "service credits",
          "cam kết chất lượng dịch vụ",
          "khấu trừ phí dịch vụ"
        ]
      },
      "risk_summary": {
        "vi": "Hợp đồng SaaS/đám mây thiếu cam kết thời gian hoạt động (uptime SLA) và cơ chế khấu trừ phí dịch vụ hoặc quyền chấm dứt khi gián đoạn kéo dài.",
        "en": "The SaaS/cloud contract lacks uptime SLA commitments, service credits, and a termination remedy for chronic service outages."
      },
      "redline_suggestion": {
        "vi": "Bổ sung: \"Nhà cung cấp cam kết chất lượng dịch vụ (SLA) với thời gian hoạt động (uptime) tối thiểu 99,9%/tháng kèm cơ chế khấu trừ phí dịch vụ theo bậc và quyền chấm dứt Hợp đồng không phạt nếu vi phạm SLA liên tiếp 03 tháng.\"",
        "en": "Add: \"Provider commits to a minimum 99.9% monthly uptime Service Level Agreement (SLA) with tiered service credits and a penalty-free termination right for chronic SLA failure over three (3) consecutive months.\""
      },
      "checklist": {
        "vi": [
          "Xác định mục tiêu uptime (thường 99,9%+) và cách tính thời gian bảo trì định kỳ.",
          "Bổ sung quyền chấm dứt không phạt nếu vi phạm SLA nghiêm trọng lặp lại."
        ],
        "en": [
          "Define monthly uptime target (typically 99.9%+) and scheduled maintenance exclusions.",
          "Include penalty-free termination right for chronic SLA breaches."
        ]
      },
      "statutory_refs": [
        {
          "doc_number": "91/2015/QH13",
          "article": "Điều 513",
          "canonical_uri": "vn/bl/2015/91-2015-qh13",
          "note": {
            "vi": "Bộ luật Dân sự 2015 — Hợp đồng dịch vụ (xác minh hiệu lực qua API).",
            "en": "Civil Code 2015 — Service contract framework (verify via API)."
          }
        }
      ]
    },
    {
      "id": "game-local-licensing-compliance",
      "category": "cross_border_licensing",
      "severity": "high",
      "mode": "missing_safeguard",
      "title": {
        "vi": "Game & Cấp phép xuyên biên giới: Thiếu điều khoản tuân thủ giấy phép G1/G2/G3/G4 và phê duyệt nội dung tại Việt Nam",
        "en": "Game / Cross-border Publishing: Missing Vietnam G1/G2/G3/G4 licensing & content approval compliance"
      },
      "match": {
        "any_phrases": [
          "game publishing",
          "online game",
          "online games",
          "video game",
          "video games",
          "mobile game",
          "mobile games",
          "in-app purchase",
          "in-app purchases",
          "phát hành game",
          "trò chơi điện tử trên mạng",
          "phát hành trò chơi"
        ],
        "unless_any_phrases": [
          "g1 license",
          "giấy phép g1",
          "g1/g2/g3/g4",
          "g2 license",
          "g3 license",
          "g4 license",
          "giấy phép g2",
          "giấy phép g3",
          "giấy phép g4",
          "chứng nhận g2",
          "chứng nhận g3",
          "chứng nhận g4",
          "147/2024/nđ-cp",
          "147/2024/nd-cp",
          "giấy phép cung cấp dịch vụ trò chơi",
          "phê duyệt nội dung kịch bản",
          "regulatory approval in vietnam",
          "local publishing license"
        ]
      },
      "risk_summary": {
        "vi": "Hợp đồng phát hành trò chơi điện tử trên mạng tại Việt Nam chưa phân định trách nhiệm xin giấy phép G1/G2/G3/G4, phê duyệt nội dung kịch bản, lưu trữ dữ liệu người chơi và tuân thủ thanh toán trong nước theo quy định quản lý dịch vụ Internet và thông tin trên mạng.",
        "en": "The Vietnam game publishing/licensing clause fails to allocate responsibility for G1/G2/G3/G4 licensing, script/content approval, local publisher sponsorship, age classification, and local payment compliance."
      },
      "redline_suggestion": {
        "vi": "Bổ sung: \"Việc phát hành Trò chơi tại Việt Nam phụ thuộc vào việc hoàn tất đầy đủ giấy phép cung cấp dịch vụ trò chơi điện tử trên mạng (G1/G2/G3/G4) và quyết định phê duyệt nội dung kịch bản theo quy định pháp luật Việt Nam hiện hành (bao gồm Nghị định 147/2024/NĐ-CP). Bên Cấp Phép có nghĩa vụ phối hợp điều chỉnh nội dung bản địa hóa để đáp ứng yêu cầu kiểm duyệt; trường hợp không được cấp phép dù đã nỗ lực hợp lý, Bên Phát Hành có quyền chấm dứt và hoàn trả khoản trả trước (MG) chưa khấu trừ.\"",
        "en": "Add: \"Commercial launch in Vietnam is conditioned upon obtaining all required online game licenses (G1/G2/G3/G4) and script/content approvals under applicable Vietnamese law (including Decree 147/2024/ND-CP). Licensor shall reasonably cooperate on localization edits required by regulators; if regulatory approval cannot be obtained despite diligent efforts, Publisher may terminate with a pro-rata refund of unrecouped Minimum Guarantee (MG).\""
      },
      "checklist": {
        "vi": [
          "Xác định rõ phân loại game G1, G2, G3 hay G4 và bên chịu chi phí/thủ tục xin cấp phép.",
          "Gắn điều kiện giải ngân Minimum Guarantee (MG) với mốc được phê duyệt nội dung kịch bản.",
          "Kiểm tra nghĩa vụ cổng thanh toán nội địa, giới hạn giờ chơi dưới 18 tuổi và lưu trữ dữ liệu tại Việt Nam."
        ],
        "en": [
          "Confirm G1/G2/G3/G4 classification and allocate licensing costs/timelines.",
          "Tie Minimum Guarantee (MG) milestone payments to regulatory content approval.",
          "Verify local payment channel, under-18 playtime limits, and Vietnam user-data compliance."
        ]
      },
      "statutory_refs": [
        {
          "doc_number": "147/2024/NĐ-CP",
          "canonical_uri": "vn/nd/2024/147-nd-cp",
          "note": {
            "vi": "Nghị định 147/2024/NĐ-CP về quản lý, cung cấp, sử dụng dịch vụ Internet và thông tin trên mạng (thay thế Nghị định 72/2013/NĐ-CP — xác minh hiệu lực qua API).",
            "en": "Decree 147/2024/ND-CP on Internet services and online information/games (superseding Decree 72/2013/ND-CP — verify via API)."
          }
        }
      ]
    },
    {
      "id": "cross-border-broad-sublicense-territory",
      "category": "cross_border_licensing",
      "severity": "medium",
      "mode": "risk_pattern",
      "title": {
        "vi": "Cấp phép xuyên biên giới: Quyền cấp phép lại (sublicense) vô thời hạn hoặc không kiểm soát lãnh thổ",
        "en": "Cross-border Licensing: Perpetual/irrevocable sublicense or unrestricted territory grant"
      },
      "match": {
        "any_phrases": [
          "perpetual, irrevocable, worldwide",
          "unrestricted right to sublicense",
          "sublicense through multiple tiers without consent",
          "cấp phép lại không cần sự đồng ý",
          "quyền sử dụng vĩnh viễn không thể hủy ngang trên toàn cầu"
        ],
        "trigger_clause_all_groups": [
          [
            "perpetual"
          ],
          [
            "irrevocable"
          ],
          [
            "worldwide"
          ]
        ],
        "unless_any_phrases": [
          "prior written consent of licensor",
          "limited to the territory",
          "sự đồng ý trước bằng văn bản của bên cấp phép",
          "trong phạm vi lãnh thổ"
        ]
      },
      "risk_summary": {
        "vi": "Phạm vi cấp phép vĩnh viễn, không thể hủy ngang hoặc cho phép cấp phép lại nhiều tầng không cần chấp thuận có thể làm mất quyền kiểm soát tài sản phần mềm/IP xuyên biên giới và gây xung đột phân phối.",
        "en": "A perpetual, irrevocable, worldwide grant or unrestricted multi-tier sublicensing right without Licensor consent risks permanent loss of commercial control over software/game IP and territorial channel conflicts."
      },
      "redline_suggestion": {
        "vi": "Đề xuất sửa: \"Quyền sử dụng được cấp có thời hạn theo Thời hạn Hợp đồng, giới hạn trong Lãnh thổ đã thỏa thuận và không được chuyển nhượng hay cấp phép lại cho bên thứ ba nếu không có sự đồng ý trước bằng văn bản của Bên Cấp Phép (ngoại trừ các nhà thầu phụ kỹ thuật chịu ràng buộc nghĩa vụ bảo mật tương đương).\"",
        "en": "Suggested redline: \"The license granted herein is limited to the Term and agreed Territory and is non-transferable and non-sublicensable without Licensor's prior written consent (except to Affiliates or technical subcontractors bound by written confidentiality and scope restrictions at least as protective as this Agreement).\""
      },
      "checklist": {
        "vi": [
          "Giới hạn rõ Lãnh thổ, Thời hạn, nền tảng (iOS/Android/PC/Web) và tính độc quyền hay không độc quyền.",
          "Yêu cầu chấp thuận bằng văn bản trước khi cấp phép lại (sublicense)."
        ],
        "en": [
          "Define Territory, Term, platforms (iOS/Android/PC/Web), and exclusivity explicitly.",
          "Require prior written consent for sublicensing and make Licensee liable for sublicensees."
        ]
      },
      "statutory_refs": [
        {
          "doc_number": "50/2005/QH11",
          "article": "Điều 47",
          "canonical_uri": "vn/luat/2005/50-2005-qh11",
          "note": {
            "vi": "Luật Sở hữu trí tuệ (đã sửa đổi 07/2022/QH15) — Hợp đồng sử dụng quyền tác giả/IP (xác minh qua API).",
            "en": "Law on Intellectual Property (as amended by 07/2022/QH15) — IP licensing rules (verify via API)."
          }
        }
      ]
    },
    {
      "id": "fct-gross-up-net-of-tax",
      "category": "fct_tax",
      "severity": "high",
      "mode": "risk_pattern",
      "title": {
        "vi": "Thuế nhà thầu (FCT): Điều khoản 'net of tax' / gross-up đẩy toàn bộ thuế nhà thầu sang bên Việt Nam",
        "en": "FCT Withholding Tax: 'Net of all taxes' / mandatory gross-up shifting Vietnam FCT to local payer"
      },
      "match": {
        "any_phrases": [
          "net of all taxes",
          "net of tax",
          "net of taxes",
          "net-of-tax",
          "net of any taxes",
          "free and clear of any withholding",
          "free and clear of all taxes",
          "gross up",
          "gross-up",
          "exclusive of withholding tax",
          "không khấu trừ bất kỳ khoản thuế nào",
          "bên mua chịu toàn bộ thuế nhà thầu",
          "giá chưa bao gồm thuế nhà thầu",
          "chưa bao gồm thuế nhà thầu",
          "không bao gồm thuế nhà thầu"
        ],
        "trigger_clause_all_groups": [
          [
            "thuế nhà thầu"
          ],
          [
            "do bên a chịu",
            "do bên mua chịu",
            "do khách hàng chịu",
            "do bên sử dụng chịu",
            "bên a chịu thuế",
            "bên a chịu toàn bộ",
            "bên mua chịu thuế",
            "bên mua chịu toàn bộ",
            "khách hàng chịu thuế",
            "khách hàng chịu toàn bộ"
          ]
        ],
        "unless_any_phrases": [
          "inclusive of foreign contractor tax",
          "withhold and remit vietnam fct",
          "đã bao gồm thuế nhà thầu",
          "khấu trừ thuế nhà thầu theo quy định"
        ]
      },
      "risk_summary": {
        "vi": "Điều khoản net-of-tax / gross-up buộc doanh nghiệp Việt Nam phải tự tính quy đổi doanh thu chịu thuế (gross-up) và gánh toàn bộ Thuế nhà thầu nước ngoài (thuế GTGT + thuế TNDN theo Thông tư 103/2014/TT-BTC), làm tăng chi phí thực tế từ ~5% đến hơn 11% giá trị hợp đồng.",
        "en": "A 'net of taxes' or gross-up clause shifts Vietnam Foreign Contractor Tax (VAT + CIT under Circular 103/2014/TT-BTC) onto the Vietnamese payer, increasing effective contract cost by ~5% to >11%."
      },
      "redline_suggestion": {
        "vi": "Đề xuất sửa: \"Giá trị Hợp đồng đã bao gồm Thuế nhà thầu nước ngoài (FCT) tại Việt Nam (nếu phát sinh). Bên Việt Nam được quyền khấu trừ, kê khai và nộp thay phần FCT theo pháp luật thuế Việt Nam từ khoản thanh toán cho Nhà cung cấp nước ngoài, đồng thời cung cấp chứng từ nộp thuế bản sao/bản dịch hợp lệ trong vòng 15 ngày làm việc để Nhà cung cấp thực hiện khấu trừ thuế nước ngoài (foreign tax credit) hoặc áp dụng Hiệp định tránh đánh thuế hai lần (DTA).\"",
        "en": "Suggested redline: \"All fees are inclusive of Vietnam Foreign Contractor Tax (FCT), if applicable. The Vietnamese payer shall withhold and remit applicable FCT in accordance with Vietnamese tax law from payments due to the Foreign Contractor and provide official tax payment receipts within fifteen (15) business days to support foreign tax credit or Double Taxation Agreement (DTA) relief.\""
      },
      "checklist": {
        "vi": [
          "Xác định rõ giá hợp đồng là Gross (đã gồm FCT) hay Net (chưa gồm FCT) và phần trăm thuế suất GTGT/TNDN tương ứng (phần mềm, bản quyền hay dịch vụ).",
          "Tách rõ cấu phần phần mềm/license (có thể miễn GTGT theo quy định) với dịch vụ kỹ thuật/bảo trì trên hợp đồng và hóa đơn.",
          "Yêu cầu đối tác nước ngoài cung cấp giấy chứng nhận cư trú thuế (TRC) nếu áp dụng DTA."
        ],
        "en": [
          "Clarify whether pricing is FCT-inclusive (Gross) or FCT-exclusive (Net) and verify VAT/CIT rates by income type (software vs royalty vs services).",
          "Itemize software license fees separately from technical support/maintenance services to avoid higher blended FCT rates.",
          "Require Tax Residency Certificate (TRC) and DTA cooperation if treaty relief applies."
        ]
      },
      "statutory_refs": [
        {
          "doc_number": "103/2014/TT-BTC",
          "canonical_uri": "vn/tt/2014/103-2014-tt-btc",
          "note": {
            "vi": "Thông tư 103/2014/TT-BTC hướng dẫn nghĩa vụ thuế áp dụng đối với tổ chức, cá nhân nước ngoài kinh doanh tại Việt Nam (FCT — xác minh hiệu lực qua API).",
            "en": "Circular 103/2014/TT-BTC on Foreign Contractor Tax (FCT) obligations in Vietnam (verify via API)."
          }
        }
      ]
    },
    {
      "id": "fct-missing-tax-allocation-certificate",
      "category": "fct_tax",
      "severity": "medium",
      "mode": "missing_safeguard",
      "title": {
        "vi": "Thuế nhà thầu (FCT): Hợp đồng xuyên biên giới thiếu phân bổ FCT & chứng từ khấu trừ thuế",
        "en": "FCT Withholding Tax: Cross-border payment clause missing FCT allocation & tax receipt delivery"
      },
      "match": {
        "any_phrases": [
          "foreign contractor",
          "foreign contractors",
          "withholding tax",
          "royalty fee",
          "royalty fees",
          "cross-border payment",
          "cross-border payments",
          "thuế nhà thầu",
          "nhà thầu nước ngoài",
          "thanh toán ra nước ngoài"
        ],
        "unless_any_phrases": [
          "tax receipt",
          "tax receipts",
          "tax payment receipts",
          "tax remittance receipts",
          "withholding tax certificate",
          "withholding tax certificates",
          "103/2014/tt-btc",
          "double taxation",
          "dta forms",
          "chứng từ nộp thuế",
          "chứng từ nộp ngân sách nhà nước",
          "hiệp định tránh đánh thuế hai lần"
        ]
      },
      "risk_summary": {
        "vi": "Điều khoản thanh toán xuyên biên giới nhắc đến thuế nhà thầu/tiền bản quyền nhưng chưa quy định rõ trách nhiệm cung cấp chứng từ nộp thuế, tách giá trị phần mềm/dịch vụ và phối hợp hồ sơ DTA, dễ gây tranh chấp khi quyết toán thuế.",
        "en": "The cross-border payment clause references FCT or royalties without specifying tax receipt delivery, fee itemization, or DTA documentation cooperation, creating tax audit and payment-dispute risk."
      },
      "redline_suggestion": {
        "vi": "Bổ sung: \"Các Bên thống nhất tách riêng trên Hợp đồng và hóa đơn giá trị phần mềm/bản quyền và dịch vụ hỗ trợ kỹ thuật. Bên thực hiện khấu trừ FCT có trách nhiệm cung cấp chứng từ nộp ngân sách nhà nước trong vòng 15 ngày làm việc kể từ ngày nộp thuế; Nhà cung cấp nước ngoài phối hợp cung cấp Giấy chứng nhận cư trú thuế (TRC) hợp pháp hóa lãnh sự khi áp dụng Hiệp định tránh đánh thuế hai lần (DTA).\"",
        "en": "Add: \"The parties shall itemize software/royalty fees separately from technical support services on invoices. The withholding party shall furnish official Vietnam tax remittance receipts within fifteen (15) business days of payment, and the Foreign Contractor shall provide a legalized Tax Residency Certificate (TRC) and required DTA forms where treaty relief is claimed.\""
      },
      "checklist": {
        "vi": [
          "Kiểm tra xem nhà cung cấp nước ngoài đã đăng ký kê khai trực tiếp trên cổng thông tin điện tử Tổng cục Thuế (NCCNN) hay chưa.",
          "Quy định thời hạn bàn giao chứng từ nộp thuế để hạch toán chi phí được trừ."
        ],
        "en": [
          "Check whether the foreign vendor is registered directly on Vietnam's GDT e-portal for overseas suppliers.",
          "Set a clear deadline for delivering official tax payment receipts for corporate tax deductibility."
        ]
      },
      "statutory_refs": [
        {
          "doc_number": "103/2014/TT-BTC",
          "canonical_uri": "vn/tt/2014/103-2014-tt-btc",
          "note": {
            "vi": "Thông tư 103/2014/TT-BTC về Thuế nhà thầu nước ngoài (xác minh hiệu lực qua API).",
            "en": "Circular 103/2014/TT-BTC on Foreign Contractor Tax (verify via API)."
          }
        }
      ]
    },
    {
      "id": "pdpa-cross-border-transfer-tia",
      "category": "pdpa",
      "severity": "high",
      "mode": "missing_safeguard",
      "title": {
        "vi": "PDPA (Luật 91/2025/QH15 & NĐ 356/2025/NĐ-CP): Chuyển dữ liệu cá nhân ra nước ngoài thiếu Hồ sơ đánh giá tác động (TIA)",
        "en": "PDPA (Law 91/2025/QH15 & Decree 356/2025/ND-CP): Cross-border personal data transfer missing TIA dossier safeguard"
      },
      "match": {
        "any_phrases": [
          "transfer personal data outside vietnam",
          "transfers personal data outside vietnam",
          "transferring personal data outside vietnam",
          "transfer of personal data outside vietnam",
          "transfer personal data outside of vietnam",
          "transfers personal data outside of vietnam",
          "transferring personal data outside of vietnam",
          "transfer of personal data outside of vietnam",
          "transfer personal data outside the territory of vietnam",
          "transfers personal data outside the territory of vietnam",
          "transfer personal data overseas",
          "transfer personal data abroad",
          "cross-border transfer of personal data",
          "cross-border personal data transfer",
          "offshore server",
          "offshore servers",
          "overseas data center",
          "overseas data centers",
          "chuyển dữ liệu cá nhân ra nước ngoài",
          "dữ liệu cá nhân ra nước ngoài",
          "dữ liệu cá nhân ra khỏi việt nam",
          "dữ liệu cá nhân ra khỏi lãnh thổ việt nam",
          "chuyển dữ liệu ra khỏi lãnh thổ việt nam",
          "chuyển dữ liệu cá nhân của khách hàng ra nước ngoài",
          "chuyển dữ liệu cá nhân của người dùng ra nước ngoài",
          "chuyển dữ liệu cá nhân của nhân viên ra nước ngoài",
          "dữ liệu cá nhân của bên a ra nước ngoài",
          "dữ liệu cá nhân của bên b ra nước ngoài",
          "dữ liệu cá nhân của các bên ra nước ngoài",
          "chuyển dữ liệu cá nhân xuyên biên giới",
          "dữ liệu cá nhân xuyên biên giới",
          "máy chủ đặt tại nước ngoài"
        ],
        "trigger_clause_all_groups": [
          [
            "personal data",
            "customer data",
            "user data",
            "end-user data",
            "employee data",
            "dữ liệu cá nhân",
            "dữ liệu người dùng",
            "dữ liệu khách hàng"
          ],
          [
            "transfer",
            "transfers",
            "transferring",
            "transferred",
            "chuyển"
          ],
          [
            "outside vietnam",
            "outside of vietnam",
            "outside the territory of vietnam",
            "out of vietnam",
            "overseas",
            "abroad",
            "cross-border",
            "ra nước ngoài",
            "ra khỏi việt nam",
            "ra khỏi lãnh thổ việt nam",
            "xuyên biên giới"
          ]
        ],
        "unless_any_phrases": [
          "transfer impact assessment",
          "outbound transfer impact assessment",
          "impact assessment dossier",
          "hồ sơ đánh giá tác động chuyển dữ liệu",
          "đánh giá tác động chuyển dữ liệu cá nhân ra nước ngoài",
          "đánh giá tác động chuyển dữ liệu cá nhân xuyên biên giới"
        ]
      },
      "risk_summary": {
        "vi": "Điều khoản cho phép chuyển dữ liệu cá nhân ra nước ngoài nhưng không quy định trách nhiệm lập, lưu giữ và gửi Hồ sơ đánh giá tác động chuyển dữ liệu cá nhân ra nước ngoài theo Luật Bảo vệ dữ liệu cá nhân 91/2025/QH15 và Nghị định 356/2025/NĐ-CP (có hiệu lực từ 01/01/2026, thay thế Nghị định 13/2023/NĐ-CP).",
        "en": "The clause contemplates transferring personal data outside Vietnam without allocating responsibility for preparing, maintaining, and filing the Outbound Transfer Impact Assessment (TIA) dossier under Personal Data Protection Law 91/2025/QH15 and Decree 356/2025/ND-CP (effective 2026-01-01, superseding Decree 13/2023/ND-CP)."
      },
      "redline_suggestion": {
        "vi": "Bổ sung: \"Đối với mọi hoạt động chuyển Dữ liệu cá nhân ra khỏi lãnh thổ Việt Nam, các Bên phải phối hợp lập, lưu giữ và gửi Hồ sơ đánh giá tác động chuyển dữ liệu cá nhân ra nước ngoài đến cơ quan chuyên trách bảo vệ dữ liệu cá nhân trong thời hạn luật định theo Luật Bảo vệ dữ liệu cá nhân 91/2025/QH15 và Nghị định 356/2025/NĐ-CP (cùng các văn bản hướng dẫn hiện hành), đồng thời ký kết thỏa thuận ràng buộc nghĩa vụ bảo vệ dữ liệu đối với bên tiếp nhận ở nước ngoài.\"",
        "en": "Add: \"For any outbound transfer of personal data from Vietnam, the parties shall cooperate to prepare, maintain, and submit the Outbound Transfer Impact Assessment (TIA) dossier to the competent personal data protection authority within the statutory deadline under Vietnam's Personal Data Protection Law 91/2025/QH15 and Decree 356/2025/ND-CP (and prevailing implementing regulations), and execute binding data-protection commitments with overseas recipients.\""
      },
      "checklist": {
        "vi": [
          "Xác định rõ vai trò Bên Kiểm soát dữ liệu, Bên Xử lý dữ liệu hoặc Bên Kiểm soát và xử lý dữ liệu.",
          "Phân công bên lập và nộp Hồ sơ đánh giá tác động xử lý (DPIA) và chuyển dữ liệu ra nước ngoài (TIA) theo Luật 91/2025/QH15 & NĐ 356/2025/NĐ-CP.",
          "Rà soát và thay thế các trích dẫn mẫu hợp đồng cũ còn viện dẫn Nghị định 13/2023/NĐ-CP (đã hết hiệu lực từ 01/01/2026) bằng công cụ xác minh hiệu lực DOS Legal API."
        ],
        "en": [
          "Define Data Controller, Data Processor, or Controller-and-Processor roles explicitly.",
          "Assign responsibility for DPIA and Outbound TIA dossier filing under Law 91/2025/QH15 & Decree 356/2025/ND-CP.",
          "Replace legacy template citations to repealed Decree 13/2023/ND-CP (superseded 2026-01-01) and verify exact article numbers via DOS Legal API."
        ]
      },
      "statutory_refs": [
        {
          "doc_number": "91/2025/QH15",
          "canonical_uri": "vn/luat/2025/91-2025-qh15",
          "note": {
            "vi": "Luật Bảo vệ dữ liệu cá nhân 2025 (hiệu lực từ 01/01/2026 — xác minh điều khoản cụ thể qua API).",
            "en": "Personal Data Protection Law 2025 (effective 2026-01-01 — verify exact articles via API)."
          }
        },
        {
          "doc_number": "356/2025/NĐ-CP",
          "canonical_uri": "vn/nd/2025/356-nd-cp",
          "note": {
            "vi": "Nghị định 356/2025/NĐ-CP hướng dẫn Luật Bảo vệ dữ liệu cá nhân (thay thế Nghị định 13/2023/NĐ-CP từ 01/01/2026 — xác minh qua API).",
            "en": "Decree 356/2025/ND-CP guiding the Personal Data Protection Law (superseding Decree 13/2023/ND-CP from 2026-01-01 — verify via API)."
          }
        }
      ]
    },
    {
      "id": "pdpa-breach-notification-72h",
      "category": "pdpa",
      "severity": "high",
      "mode": "missing_safeguard",
      "title": {
        "vi": "PDPA (Luật 91/2025/QH15 & NĐ 356/2025/NĐ-CP): Điều khoản dữ liệu cá nhân thiếu nghĩa vụ thông báo sự cố vi phạm trong 72 giờ",
        "en": "PDPA (Law 91/2025/QH15 & Decree 356/2025/ND-CP): Personal data clause missing 72-hour breach notification safeguard"
      },
      "match": {
        "any_phrases": [
          "personal data",
          "data processing",
          "data processor",
          "dữ liệu cá nhân",
          "xử lý dữ liệu cá nhân",
          "bảo vệ dữ liệu cá nhân"
        ],
        "unless_any_phrases": [
          "breach notification within 24 hours",
          "breach notification within 48 hours",
          "breach notification within 72 hours",
          "72-hour regulatory breach notification",
          "notify data breach within 24 hours",
          "notify data breach within 48 hours",
          "notify data breach within 72 hours",
          "notify breaches within 24 hours",
          "notify breaches within 48 hours",
          "notify breaches within 72 hours",
          "thông báo vi phạm dữ liệu trong 24 giờ",
          "thông báo vi phạm dữ liệu trong 48 giờ",
          "thông báo vi phạm dữ liệu trong 72 giờ",
          "thông báo vi phạm dữ liệu cá nhân trong thời hạn 72 giờ",
          "thông báo sự cố dữ liệu trong 24 giờ",
          "thông báo sự cố dữ liệu trong 72 giờ"
        ],
        "unless_clause_all_groups": [
          [
            "notify",
            "notifies",
            "notified",
            "notification",
            "notice",
            "thông báo"
          ],
          [
            "data breach",
            "data breaches",
            "personal data breach",
            "personal data breaches",
            "breach of personal data",
            "breaches of personal data",
            "breach of data",
            "security incident",
            "security breach",
            "vi phạm dữ liệu",
            "sự cố dữ liệu",
            "sự cố bảo mật",
            "sự cố an ninh",
            "vi phạm quy định bảo vệ dữ liệu",
            "vi phạm quy định về bảo vệ dữ liệu",
            "vi phạm bảo vệ dữ liệu"
          ],
          [
            "1 hour",
            "2 hours",
            "3 hours",
            "4 hours",
            "5 hours",
            "6 hours",
            "8 hours",
            "12 hours",
            "24 hours",
            "36 hours",
            "48 hours",
            "72 hours",
            "1 day",
            "2 days",
            "3 days",
            "1 giờ",
            "2 giờ",
            "3 giờ",
            "4 giờ",
            "5 giờ",
            "6 giờ",
            "8 giờ",
            "12 giờ",
            "24 giờ",
            "36 giờ",
            "48 giờ",
            "72 giờ",
            "1 ngày",
            "2 ngày",
            "3 ngày"
          ]
        ]
      },
      "risk_summary": {
        "vi": "Pháp luật bảo vệ dữ liệu cá nhân Việt Nam (Luật 91/2025/QH15 & Nghị định 356/2025/NĐ-CP) yêu cầu thông báo vi phạm bảo vệ dữ liệu cá nhân cho cơ quan có thẩm quyền trong thời hạn luật định (72 giờ); hợp đồng không quy định thời hạn thông báo ngắn hơn (24–48 giờ) từ Bên Xử lý dữ liệu sẽ khiến Bên Kiểm soát không kịp tuân thủ.",
        "en": "Vietnam's personal data protection framework (Law 91/2025/QH15 & Decree 356/2025/ND-CP) requires notifying authorities of personal data breaches within the statutory 72-hour window; without a shorter vendor-to-controller breach notice deadline (24–48 hours), the Controller risks statutory non-compliance."
      },
      "redline_suggestion": {
        "vi": "Bổ sung: \"Khi phát hiện bất kỳ sự cố hoặc vi phạm nào liên quan đến Dữ liệu cá nhân, Bên Xử lý dữ liệu phải thông báo bằng văn bản cho Bên Kiểm soát dữ liệu trong vòng không quá 24 giờ (kèm đầy đủ thông tin khắc phục) để Bên Kiểm soát kịp thời thực hiện nghĩa vụ thông báo vi phạm dữ liệu cá nhân trong thời hạn 72 giờ theo Luật Bảo vệ dữ liệu cá nhân 91/2025/QH15 và Nghị định 356/2025/NĐ-CP.\"",
        "en": "Add: \"Upon becoming aware of any actual or suspected Personal Data Breach, Data Processor shall notify Data Controller in writing without undue delay and in any event within twenty-four (24) hours, providing all remediation details necessary for Controller to meet the mandatory 72-hour regulatory breach notification deadline under Vietnam's Personal Data Protection Law 91/2025/QH15 and Decree 356/2025/ND-CP.\""
      },
      "checklist": {
        "vi": [
          "Đặt mốc thông báo sự cố dữ liệu từ nhà cung cấp trong vòng 24–48 giờ để kịp hạn luật định 72 giờ.",
          "Yêu cầu sự đồng ý rõ ràng (explicit consent) và biện pháp bảo vệ bổ sung cho dữ liệu cá nhân nhạy cảm theo Luật 91/2025/QH15 & NĐ 356/2025/NĐ-CP."
        ],
        "en": [
          "Require vendor data-breach notice within 24–48 hours to preserve time for the 72-hour statutory filing.",
          "Confirm explicit opt-in consent and heightened safeguards for sensitive personal data under Law 91/2025/QH15 & Decree 356/2025/ND-CP."
        ]
      },
      "statutory_refs": [
        {
          "doc_number": "91/2025/QH15",
          "canonical_uri": "vn/luat/2025/91-2025-qh15",
          "note": {
            "vi": "Luật Bảo vệ dữ liệu cá nhân 2025 — Nghĩa vụ thông báo vi phạm bảo vệ dữ liệu cá nhân (xác minh điều khoản cụ thể qua API).",
            "en": "Personal Data Protection Law 2025 — Personal data breach notification duties (verify exact articles via API)."
          }
        },
        {
          "doc_number": "356/2025/NĐ-CP",
          "canonical_uri": "vn/nd/2025/356-nd-cp",
          "note": {
            "vi": "Nghị định 356/2025/NĐ-CP hướng dẫn Luật Bảo vệ dữ liệu cá nhân (thay thế NĐ 13/2023/NĐ-CP từ 01/01/2026 — xác minh qua API).",
            "en": "Decree 356/2025/ND-CP guiding Law 91/2025/QH15 (superseding Decree 13/2023/ND-CP from 2026-01-01 — verify via API)."
          }
        }
      ]
    },
    {
      "id": "ip-moral-rights-waiver-unenforceable",
      "category": "ip_ownership",
      "severity": "medium",
      "mode": "risk_pattern",
      "title": {
        "vi": "Sở hữu trí tuệ: Điều khoản chuyển nhượng/từ bỏ toàn bộ quyền nhân thân có rủi ro vô hiệu tại Việt Nam",
        "en": "IP Ownership: Blanket assignment/waiver of moral rights may be unenforceable under Vietnam IP Law"
      },
      "match": {
        "any_phrases": [
          "waive all moral rights",
          "waives all moral rights",
          "waive any moral rights",
          "waives any moral rights",
          "waive any and all moral rights",
          "waives any and all moral rights",
          "assign all moral rights",
          "assigns all moral rights",
          "assign any and all moral rights",
          "assigns any and all moral rights",
          "transfer of moral rights",
          "từ bỏ toàn bộ quyền nhân thân",
          "chuyển nhượng toàn bộ quyền nhân thân",
          "chuyển giao quyền nhân thân"
        ],
        "unless_any_phrases": [
          "to the fullest extent permitted by applicable law",
          "right to name the work",
          "trong phạm vi tối đa pháp luật cho phép",
          "quyền đặt tên cho tác phẩm"
        ]
      },
      "risk_summary": {
        "vi": "Theo Luật Sở hữu trí tuệ Việt Nam (Điều 19 & Điều 45), phần lớn quyền nhân thân của tác giả (đứng tên, bảo vệ sự toàn vẹn tác phẩm...) không thể chuyển nhượng (ngoại trừ quyền đặt tên tác phẩm theo thỏa thuận). Điều khoản từ bỏ tuyệt đối kiểu US/UK có thể vô hiệu từng phần tại Việt Nam.",
        "en": "Under Vietnam's Law on Intellectual Property (Articles 19 & 45), most author moral rights are non-transferable (with limited exceptions such as the right to name the work by agreement). US/UK-style blanket waivers may be partially unenforceable."
      },
      "redline_suggestion": {
        "vi": "Đề xuất sửa: \"Bên Thực Hiện chuyển nhượng toàn bộ quyền tài sản và quyền công bố tác phẩm đối với Sản Phẩm Bàn Giao cho Công Ty. Đối với các quyền nhân thân theo Luật Sở hữu trí tuệ Việt Nam, trong phạm vi tối đa pháp luật cho phép, tác giả đồng ý chuyển giao quyền đặt tên tác phẩm và đồng ý trước cho Công Ty được quyền chỉnh sửa, cập nhật, bản địa hóa và phát triển sản phẩm phái sinh mà không làm phương hại danh dự, uy tín của tác giả.\"",
        "en": "Suggested redline: \"Contractor assigns all economic rights and publication rights in the Deliverables to Company. With respect to moral rights under Vietnam's Law on Intellectual Property, to the fullest extent permitted by applicable law, Contractor agrees to transfer the right to name the work and grants prior consent for Company to modify, update, localize, and create derivative works without prejudicing the author's honor or reputation.\""
      },
      "checklist": {
        "vi": [
          "Tách rõ chuyển nhượng toàn bộ quyền tài sản (Điều 20) với cơ chế đồng ý chỉnh sửa đối với quyền nhân thân (Điều 19).",
          "Yêu cầu nhà thầu cam kết đã ký thỏa thuận SHTT hợp lệ với từng lập trình viên/nhân sự trực tiếp tạo mã nguồn."
        ],
        "en": [
          "Separate full assignment of economic rights (Art. 20) from prior modification consent for moral rights (Art. 19).",
          "Require vendor warranty of valid IP assignment agreements with all individual developers/subcontractors."
        ]
      },
      "statutory_refs": [
        {
          "doc_number": "50/2005/QH11",
          "article": "Điều 19",
          "canonical_uri": "vn/luat/2005/50-2005-qh11",
          "note": {
            "vi": "Luật Sở hữu trí tuệ (sửa đổi bởi Luật 07/2022/QH15) — Quyền nhân thân và hạn chế chuyển nhượng (xác minh qua API).",
            "en": "Law on Intellectual Property (amended by Law 07/2022/QH15) — Moral rights and transferability limits (verify via API)."
          }
        }
      ]
    },
    {
      "id": "ip-background-foreground-blur",
      "category": "ip_ownership",
      "severity": "high",
      "mode": "missing_safeguard",
      "title": {
        "vi": "Sở hữu trí tuệ: Thiếu tách bạch Background IP (SHTT sẵn có) và Foreground IP (Sản phẩm bàn giao)",
        "en": "IP Ownership: Missing separation between Background IP and Foreground IP / Deliverables"
      },
      "match": {
        "any_phrases": [
          "intellectual property",
          "work made for hire",
          "source code",
          "software development",
          "quyền sở hữu trí tuệ",
          "mã nguồn",
          "phát triển phần mềm",
          "sản phẩm bàn giao"
        ],
        "unless_any_phrases": [
          "background ip",
          "background intellectual property",
          "pre-existing ip",
          "pre-existing intellectual property",
          "sở hữu trí tuệ sẵn có",
          "quyền sở hữu trí tuệ có sẵn",
          "tài sản trí tuệ nền"
        ]
      },
      "risk_summary": {
        "vi": "Điều khoản SHTT không tách bạch rõ Tài sản trí tuệ nền (Background IP) với Tài sản trí tuệ hình thành từ hợp đồng (Foreground IP), dễ dẫn đến tranh chấp quyền sở hữu thư viện dùng chung, công cụ SDK hoặc thiếu quyền sử dụng lâu dài cho phần Background IP tích hợp trong sản phẩm.",
        "en": "Failing to distinguish Background (pre-existing) IP from Foreground IP/Deliverables creates ownership disputes over reusable SDKs/frameworks or leaves the buyer without a perpetual license to embedded Background IP."
      },
      "redline_suggestion": {
        "vi": "Bổ sung: \"Mỗi Bên giữ toàn quyền sở hữu đối với Tài sản trí tuệ có sẵn (Background IP) của mình. Toàn bộ quyền sở hữu trí tuệ đối với Sản phẩm bàn giao được phát triển riêng theo Hợp đồng (Foreground IP) thuộc sở hữu duy nhất của Khách hàng sau khi thanh toán đầy đủ. Trường hợp Sản phẩm bàn giao có tích hợp Background IP của Nhà cung cấp, Nhà cung cấp cấp cho Khách hàng quyền sử dụng không độc quyền, vĩnh viễn, không trả phí bản quyền để vận hành và khai thác Sản phẩm bàn giao.\"",
        "en": "Add: \"Each party retains sole ownership of its Background IP (pre-existing intellectual property). All right, title, and interest in custom Deliverables created under this Agreement (Foreground IP) shall vest exclusively in Customer upon full payment. To the extent any Provider Background IP is incorporated into Deliverables, Provider grants Customer a perpetual, worldwide, non-exclusive, royalty-free license to use such Background IP solely as embedded in the Deliverables.\""
      },
      "checklist": {
        "vi": [
          "Liệt kê rõ Background IP và các thành phần mã nguồn mở (OSS) đi kèm (tránh giấy phép copyleft mạnh như GPL nếu là phần mềm đóng).",
          "Bổ sung nghĩa vụ bồi hoàn vi phạm SHTT bên thứ ba (IP indemnity)."
        ],
        "en": [
          "Schedule Background IP and disclose Open Source Software (OSS) licenses (flag copyleft licenses like GPL/AGPL).",
          "Include third-party IP infringement indemnification."
        ]
      },
      "statutory_refs": [
        {
          "doc_number": "07/2022/QH15",
          "canonical_uri": "vn/luat/2022/07-2022-qh15",
          "note": {
            "vi": "Luật sửa đổi, bổ sung một số điều của Luật Sở hữu trí tuệ 2022 (xác minh hiệu lực qua API).",
            "en": "Law 07/2022/QH15 amending the Law on Intellectual Property (verify via API)."
          }
        }
      ]
    },
    {
      "id": "gov-law-foreign-mandatory-vn-override",
      "category": "governing_law_arbitration",
      "severity": "high",
      "mode": "risk_pattern",
      "title": {
        "vi": "Luật áp dụng & Giải quyết tranh chấp: Chọn tòa án nước ngoài gây khó khăn công nhận và cho thi hành bản án tại Việt Nam",
        "en": "Governing Law & Dispute Resolution: Foreign court jurisdiction risks unenforceability in Vietnam"
      },
      "match": {
        "any_phrases": [
          "courts of singapore",
          "singapore courts",
          "courts of england",
          "courts of delaware",
          "courts of the state of delaware",
          "courts of california",
          "courts of the state of california",
          "courts of new york",
          "courts of the state of new york",
          "courts of hong kong",
          "foreign court",
          "tòa án có thẩm quyền tại singapore",
          "tòa án singapore",
          "tòa án của singapore",
          "tòa án tại singapore",
          "tòa án anh",
          "tòa án tại anh",
          "tòa án hồng kông",
          "tòa án tại hồng kông",
          "tòa án new york",
          "tòa án delaware",
          "tòa án california",
          "tòa án nước ngoài"
        ],
        "unless_any_phrases": [
          "viac",
          "siac",
          "icc arbitration",
          "vietnam international arbitration centre",
          "courts of vietnam",
          "tòa án việt nam",
          "tòa án nhân dân",
          "trọng tài quốc tế việt nam",
          "trọng tài thương mại"
        ]
      },
      "risk_summary": {
        "vi": "Bản án của tòa án nhiều quốc gia (như Mỹ, Anh, Singapore) khó được công nhận và cho thi hành tại Việt Nam do thiếu hiệp định tương trợ tư pháp song phương. Trọng tài thương mại (VIAC hoặc SIAC theo Công ước New York 1958) có khả năng thi hành cao hơn rõ rệt.",
        "en": "Foreign court judgments (e.g., US, UK, Singapore) are difficult to recognize and enforce in Vietnam due to limited bilateral judicial-assistance treaties. Commercial arbitration (VIAC or SIAC under the 1958 New York Convention) offers substantially stronger enforceability."
      },
      "redline_suggestion": {
        "vi": "Đề xuất sửa: \"Mọi tranh chấp phát sinh từ hoặc liên quan đến Hợp đồng này sẽ được giải quyết chung thẩm bằng trọng tài tại Trung tâm Trọng tài Quốc tế Việt Nam (VIAC) theo Quy tắc tố tụng trọng tài của VIAC [hoặc tại SIAC nếu giao dịch xuyên biên giới quy mô lớn], với hội đồng gồm 03 trọng tài viên, ngôn ngữ trọng tài là tiếng Anh/tiếng Việt. Các Bên lưu ý các quy phạm bắt buộc của pháp luật Việt Nam (thuế, dữ liệu cá nhân, giấy phép) vẫn áp dụng.\"",
        "en": "Suggested redline: \"Any dispute arising out of or in connection with this Agreement shall be finally resolved by arbitration administered by the Vietnam International Arbitration Centre (VIAC) under the VIAC Rules [or SIAC under the SIAC Rules for cross-border deals], before a panel of three (3) arbitrators, with the seat of arbitration in Ho Chi Minh City / Singapore. Mandatory Vietnamese statutory rules (tax, data protection, licensing) remain applicable.\""
      },
      "checklist": {
        "vi": [
          "Ưu tiên VIAC (tại Việt Nam) hoặc SIAC (giao dịch quốc tế) thay cho tòa án nước ngoài.",
          "Quy định rõ ngôn ngữ ưu tiên (prevailing language) nếu hợp đồng song ngữ Việt-Anh.",
          "Kiểm tra điều kiện yếu tố nước ngoài (Điều 663–664 BLDS 2015) nếu chọn luật nước ngoài."
        ],
        "en": [
          "Prefer VIAC (domestic/Vietnam-focused) or SIAC (cross-border) arbitration over foreign courts.",
          "Specify the prevailing language for bilingual EN/VI contracts.",
          "Verify foreign-element eligibility (Civil Code 2015 Art. 663–664) before agreeing to foreign governing law."
        ]
      },
      "statutory_refs": [
        {
          "doc_number": "54/2010/QH12",
          "canonical_uri": "vn/luat/2010/54-2010-qh12",
          "note": {
            "vi": "Luật Trọng tài thương mại 2010 (xác minh hiệu lực qua API).",
            "en": "Law on Commercial Arbitration 2010 (verify via API)."
          }
        },
        {
          "doc_number": "91/2015/QH13",
          "article": "Điều 664",
          "canonical_uri": "vn/bl/2015/91-2015-qh13",
          "note": {
            "vi": "Bộ luật Dân sự 2015 — Xác định pháp luật áp dụng đối với quan hệ dân sự có yếu tố nước ngoài.",
            "en": "Civil Code 2015 — Determining applicable law for civil relations involving foreign elements."
          }
        }
      ]
    },
    {
      "id": "commercial-penalty-cap-8-percent",
      "category": "governing_law_arbitration",
      "severity": "high",
      "mode": "risk_pattern",
      "title": {
        "vi": "Phạt vi phạm thương mại: Nguy cơ vượt trần phạt 8% theo Điều 301 Luật Thương mại 2005",
        "en": "Commercial Penalty Cap: Liquidated damages / breach penalty may exceed Vietnam's 8% statutory cap"
      },
      "match": {
        "any_phrases": [
          "liquidated damages",
          "tiền bồi thường ấn định trước"
        ],
        "numeric_percent_above": {
          "context_any_phrases": [
            "penalty",
            "penalties",
            "liquidated damages",
            "phạt vi phạm",
            "mức phạt",
            "phạt hợp đồng",
            "bị phạt",
            "chịu phạt",
            "nộp phạt",
            "khoản phạt",
            "tiền phạt",
            "phạt chậm"
          ],
          "threshold": 8
        },
        "unless_any_phrases": [
          "not exceed 8%",
          "not exceeding 8%",
          "not exceed eight percent",
          "not exceeding eight percent",
          "capped at 8%",
          "không quá 8%",
          "không vượt quá 8%"
        ]
      },
      "risk_summary": {
        "vi": "Đối với hợp đồng thương mại áp dụng pháp luật Việt Nam, mức phạt vi phạm bị khống chế tối đa 8% giá trị phần nghĩa vụ hợp đồng bị vi phạm (Điều 301 Luật Thương mại 2005), và điều khoản 'liquidated damages' ấn định trước không chứng minh thiệt hại thực tế có nguy cơ bị tòa án/trọng tài bác bỏ phần vượt trần.",
        "en": "For commercial contracts governed by Vietnamese law, contractual penalties are capped at 8% of the value of the breached contractual obligation (Article 301, Commercial Law 2005), and pre-agreed 'liquidated damages' without proof of actual loss risk being struck down above the statutory cap."
      },
      "redline_suggestion": {
        "vi": "Đề xuất sửa: \"Bên vi phạm phải chịu phạt vi phạm bằng tối đa 8% giá trị phần nghĩa vụ hợp đồng bị vi phạm theo Điều 301 Luật Thương mại 2005, đồng thời bồi thường toàn bộ thiệt hại thực tế, trực tiếp do hành vi vi phạm gây ra (phù hợp với giới hạn trách nhiệm tại Hợp đồng này).\"",
        "en": "Suggested redline: \"The breaching party shall pay a contractual penalty not exceeding eight percent (8%) of the value of the breached contractual obligation in accordance with Article 301 of the Vietnam Commercial Law 2005, in addition to compensation for actual, direct damages proven (subject to the contractual liability cap).\""
      },
      "checklist": {
        "vi": [
          "Kiểm tra xem hợp đồng chịu điều chỉnh của Luật Thương mại (trần 8%) hay Luật Xây dựng / Bộ luật Dân sự.",
          "Tách rõ điều khoản phạt vi phạm (<=8%) và điều khoản bồi thường thiệt hại thực tế để cả hai đều có hiệu lực."
        ],
        "en": [
          "Confirm whether Commercial Law 2005 (8% cap) or another sector statute (e.g., Construction Law) governs.",
          "Explicitly separate the contractual penalty (<=8%) from actual direct damages compensation so both remedies remain enforceable."
        ]
      },
      "statutory_refs": [
        {
          "doc_number": "36/2005/QH11",
          "article": "Điều 301",
          "canonical_uri": "vn/luat/2005/36-2005-qh11",
          "note": {
            "vi": "Luật Thương mại 2005 — Mức phạt vi phạm tối đa 8% giá trị phần nghĩa vụ hợp đồng bị vi phạm (xác minh qua API).",
            "en": "Commercial Law 2005 — 8% maximum penalty cap on breached commercial obligation value (verify via API)."
          }
        }
      ]
    }
  ]
};
