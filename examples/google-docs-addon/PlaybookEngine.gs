/**
 * Zero-dependency Corporate Legal Playbook Engine for the DOS.AI Google Docs
 * Apps Script Add-on (`examples/google-docs-addon/`).
 *
 * Mirrors the Corporate Legal Playbook JSON schema (`examples/word-addin/playbooks/playbook.schema.json`)
 * with ReDoS-safe linear-time phrase & clause matching across 7 Vietnam Tech/Game/Fintech
 * contract domains:
 *   1. NDA (`nda`)
 *   2. SaaS (`saas`)
 *   3. Cross-border Licensing & Game Publishing (`cross_border_licensing`)
 *   4. Foreign Contractor Withholding Tax (`fct_tax`)
 *   5. Personal Data Protection (`pdpa` — Law 91/2025/QH15, Decree 356/2025/NĐ-CP & legacy Decree 13/2023/NĐ-CP)
 *   6. Intellectual Property Ownership (`ip_ownership`)
 *   7. Governing Law / 8% Commercial Penalty Cap / Arbitration (`governing_law_arbitration`)
 *
 * Runs 100% offline inside Google Apps Script V8 or Node 22+ with zero external dependencies.
 *
 * Disclaimer: Not legal advice, not tax advice, and not professional advice.
 *
 * @license Apache-2.0
 */

const MAX_PLAYBOOK_TEXT_LENGTH = 20000;

const PLAYBOOK_SEVERITY_ORDER = {
  high: 0,
  medium: 1,
  low: 2,
};

const PLAYBOOK_ALLOWED_CATEGORIES = [
  'nda',
  'saas',
  'cross_border_licensing',
  'fct_tax',
  'pdpa',
  'ip_ownership',
  'governing_law_arbitration',
];

const PLAYBOOK_ALLOWED_SEVERITIES = ['high', 'medium', 'low'];
const PLAYBOOK_ALLOWED_MODES = ['risk_pattern', 'missing_safeguard'];

const DOCS_LEGAL_DISCLAIMERS = {
  vi: 'Lưu ý: Thông tin trích dẫn pháp luật, Playbook rà soát hợp đồng, gợi ý redline, biểu thuế HS/FTA và thủ tục hành chính TTHC chỉ mang tính tham khảo tự động, không phải tư vấn pháp lý, không phải tư vấn thuế và không thay thế tư vấn chuyên môn. Luôn đối chiếu văn bản quy phạm pháp luật chính thức và tham khảo luật sư hoặc chuyên gia thuế trước khi quyết định.',
  en: 'Not legal advice, not tax advice, and not professional advice. Automated legal citation verification, Playbook redline suggestions, HS/FTA tariff estimates, and TTHC procedure summaries are for general informational reference only — always verify against official Vietnamese statutory texts and consult a licensed lawyer or certified tax adviser before making legal, tax, or filing decisions.',
};

const VN_CORPORATE_DOCS_PLAYBOOK = {
  schema_version: '1.0.0',
  id: 'vn-corporate-tech-game',
  version: '1.0.0',
  name: {
    vi: 'Playbook Pháp chế Doanh nghiệp VN — Tech, Game & Fintech',
    en: 'Vietnam Corporate Legal Playbook — Tech, Game & Fintech',
  },
  description: {
    vi: 'Bộ quy tắc rà soát điều khoản hợp đồng offline và danh mục đề xuất sửa đổi (redline) song ngữ Việt-Anh cho Google Docs: NDA, SaaS, Cấp phép Game/Tech, Thuế nhà thầu (FCT), Bảo vệ dữ liệu cá nhân (PDPA — Luật 91/2025/QH15, NĐ 356/2025/NĐ-CP & NĐ 13/2023/NĐ-CP), Sở hữu trí tuệ (IP) và Luật áp dụng / Trần phạt 8% / Trọng tài.',
    en: 'Offline declarative contract-screening ruleset and bilingual EN/VI redline checklist for Google Docs covering NDA, SaaS, Game/Tech Licensing, Foreign Contractor Withholding Tax (FCT), PDPA (Law 91/2025/QH15, Decree 356/2025/ND-CP & legacy Decree 13/2023/ND-CP), IP Ownership, and Governing Law / 8% Penalty Cap / Arbitration.',
  },
  disclaimers: {
    vi: DOCS_LEGAL_DISCLAIMERS.vi,
    en: DOCS_LEGAL_DISCLAIMERS.en,
  },
  categories: PLAYBOOK_ALLOWED_CATEGORIES.slice(),
  rules: [
    {
      id: 'nda-missing-return-destroy',
      category: 'nda',
      severity: 'medium',
      mode: 'missing_safeguard',
      title: {
        vi: 'NDA: Thiếu nghĩa vụ hoàn trả hoặc tiêu hủy thông tin mật khi chấm dứt',
        en: 'NDA: Missing return or secure destruction obligation for Confidential Information',
      },
      match: {
        any_phrases: [
          'confidential information',
          'non-disclosure',
          'thông tin mật',
          'bảo mật thông tin',
          'thỏa thuận bảo mật',
        ],
        unless_any_phrases: [
          'return or destroy',
          'return or securely destroy',
          'return and destroy',
          'destroy all copies',
          'hoàn trả hoặc tiêu hủy',
          'hoàn trả và tiêu hủy',
          'trả lại hoặc tiêu hủy',
          'tiêu hủy toàn bộ bản sao',
        ],
      },
      risk_summary: {
        vi: 'Điều khoản bảo mật chưa quy định nghĩa vụ hoàn trả hoặc tiêu hủy toàn bộ bản sao thông tin mật (kèm xác nhận bằng văn bản) khi chấm dứt hợp đồng.',
        en: 'The confidentiality clause lacks an explicit obligation to return or securely destroy all copies of Confidential Information (with written certification) upon termination.',
      },
      redline_suggestion: {
        vi: 'Bổ sung: "Trong vòng 15 ngày kể từ khi chấm dứt Hợp đồng hoặc theo yêu cầu bằng văn bản, Bên Tiếp Nhận phải hoàn trả hoặc tiêu hủy an toàn toàn bộ Thông Tin Mật (gồm bản sao điện tử) và xác nhận bằng văn bản."',
        en: 'Add: "Within fifteen (15) days of termination or written request, Receiving Party shall return or securely destroy all Confidential Information (including electronic copies) and certify compliance in writing."',
      },
      checklist: {
        vi: [
          'Xác định rõ bảo mật song phương (mutual) nếu cả hai bên trao đổi tài liệu kỹ thuật.',
          'Tách thời hạn bảo mật thông tin thường (2–5 năm) với bí mật kinh doanh.',
          'Yêu cầu hoàn trả hoặc tiêu hủy kèm văn bản xác nhận trong 15 ngày.',
        ],
        en: [
          'Confirm mutual confidentiality if both parties share technical/commercial materials.',
          'Separate general confidentiality survival (2–5 years) from statutory trade secrets.',
          'Require return/destruction within 15 days with written certification.',
        ],
      },
      statutory_refs: [
        {
          doc_number: '91/2015/QH13',
          article: 'Điều 387',
          canonical_uri: 'vn/bl/2015/91-2015-qh13',
          note: {
            vi: 'Bộ luật Dân sự 2015 — Nghĩa vụ bảo mật thông tin trong giao kết hợp đồng.',
            en: 'Civil Code 2015 — Confidentiality obligations during contract formation.',
          },
        },
      ],
    },
    {
      id: 'saas-unlimited-liability',
      category: 'saas',
      severity: 'high',
      mode: 'risk_pattern',
      title: {
        vi: 'SaaS: Trách nhiệm bồi thường không giới hạn hoặc bao gồm thiệt hại gián tiếp',
        en: 'SaaS: Unlimited liability or uncapped consequential/indirect damages',
      },
      match: {
        any_phrases: [
          'unlimited liability',
          'uncapped liability',
          'liability shall be unlimited',
          'no cap on liability',
          'all indirect and consequential damages',
          'trách nhiệm không giới hạn',
          'trách nhiệm bồi thường không giới hạn',
          'không giới hạn trách nhiệm',
          'bồi thường không giới hạn',
          'bồi thường toàn bộ thiệt hại gián tiếp',
        ],
        unless_any_phrases: [
          'aggregate liability shall not exceed',
          'total liability shall not exceed',
          'liability is capped at',
          'tổng trách nhiệm bồi thường không vượt quá',
          'giới hạn trách nhiệm tối đa bằng',
        ],
      },
      risk_summary: {
        vi: 'Điều khoản trách nhiệm không có mức trần (liability cap) hoặc buộc bồi thường thiệt hại gián tiếp/mất lợi nhuận, tạo rủi ro tài chính lớn cho hợp đồng SaaS/phần mềm.',
        en: 'Uncapped liability or broad indirect/consequential damages creates disproportionate financial exposure for SaaS and software contracts.',
      },
      redline_suggestion: {
        vi: 'Đề xuất: "Tổng trách nhiệm bồi thường lũy kế của mỗi Bên theo Hợp đồng này không vượt quá tổng phí dịch vụ đã thanh toán trong 12 tháng liền trước sự kiện phát sinh trách nhiệm, và không Bên nào chịu trách nhiệm đối với thiệt hại gián tiếp hoặc mất lợi nhuận."',
        en: 'Propose: "Each Party\'s aggregate liability under this Agreement shall not exceed the total fees paid or payable during the twelve (12) months preceding the claim, and neither Party shall be liable for indirect or consequential damages."',
      },
      checklist: {
        vi: [
          'Đặt trần trách nhiệm (thường bằng 12 tháng phí dịch vụ).',
          'Loại trừ thiệt hại gián tiếp, mất lợi nhuận, gián đoạn kinh doanh.',
          'Chỉ tách ngoại lệ giới hạn (super-cap) cho vi phạm IP, bảo mật hoặc cố ý gây thiệt hại.',
        ],
        en: [
          'Cap aggregate liability (market standard: 12 months of fees paid/payable).',
          'Exclude indirect, special, and consequential damages / lost profits.',
          'Limit carve-outs (or apply a 2x super-cap) to IP indemnity, confidentiality, or willful misconduct.',
        ],
      },
      statutory_refs: [
        {
          doc_number: '91/2015/QH13',
          article: 'Điều 360',
          canonical_uri: 'vn/bl/2015/91-2015-qh13',
          note: {
            vi: 'Bộ luật Dân sự 2015 — Trách nhiệm bồi thường thiệt hại do vi phạm nghĩa vụ.',
            en: 'Civil Code 2015 — Liability for damages due to breach of obligations.',
          },
        },
      ],
    },
    {
      id: 'game-tech-licensing-g1-approval',
      category: 'cross_border_licensing',
      severity: 'high',
      mode: 'missing_safeguard',
      title: {
        vi: 'Cấp phép Game/Tech: Thiếu điều kiện tiên quyết về Giấy phép G1/G2/G3/G4 và phê duyệt kịch bản',
        en: 'Game/Tech Licensing: Missing regulatory license (G1/G2/G3/G4) & content approval condition precedent',
      },
      match: {
        any_phrases: [
          'game publishing',
          'online game',
          'video game',
          'mobile game',
          'phát hành trò chơi',
          'trò chơi điện tử trên mạng',
          'cấp phép trò chơi',
          'licensing agreement',
        ],
        unless_any_phrases: [
          'giấy phép g1',
          'giấy phép cung cấp dịch vụ trò chơi',
          'phê duyệt nội dung kịch bản',
          'g1 license',
          'g1/g2',
          'content approval',
          'nghị định 147/2024/nđ-cp',
          '147/2024/nđ-cp',
        ],
      },
      risk_summary: {
        vi: 'Hợp đồng cấp phép/phát hành trò chơi điện tử trên mạng tại Việt Nam chưa gắn điều kiện tiên quyết về giấy phép G1/G2/G3/G4 và quyết định phê duyệt nội dung kịch bản theo Nghị định 147/2024/NĐ-CP.',
        en: 'Cross-border online game publishing/licensing into Vietnam omits condition-precedent clauses for G1/G2/G3/G4 licenses and game content approval under Decree 147/2024/ND-CP.',
      },
      redline_suggestion: {
        vi: 'Bổ sung: "Việc ra mắt thương mại và thanh toán khoản Minimum Guarantee (MG) tại Việt Nam phụ thuộc điều kiện tiên quyết là Bên Phát Hành được cấp phép G1/G2/G3/G4 và Quyết định phê duyệt nội dung, kịch bản theo Nghị định 147/2024/NĐ-CP."',
        en: 'Add: "Commercial launch and Minimum Guarantee (MG) milestone payments in Vietnam are conditioned upon obtaining the applicable G1/G2/G3/G4 license and content approval under Decree 147/2024/ND-CP."',
      },
      checklist: {
        vi: [
          'Gắn mốc thanh toán MG với kết quả phê duyệt kịch bản game tại cơ quan quản lý VN.',
          'Quy định cơ chế hoàn trả MG hoặc thay thế tựa game nếu hồ sơ bị từ chối vì lý do pháp lý.',
          'Xác minh hiệu lực Nghị định 147/2024/NĐ-CP qua DOS Legal API.',
        ],
        en: [
          'Tie Minimum Guarantee (MG) tranches to Vietnam regulatory content approval.',
          'Include MG refund or title-substitution remedy if approval is refused on regulatory grounds.',
          'Verify Decree 147/2024/ND-CP operative status via DOS Legal API.',
        ],
      },
      statutory_refs: [
        {
          doc_number: '147/2024/NĐ-CP',
          article: 'Điều 37',
          canonical_uri: 'vn/nd/2024/147-2024-nd-cp',
          note: {
            vi: 'Nghị định 147/2024/NĐ-CP — Quản lý, cung cấp, sử dụng dịch vụ Internet và trò chơi điện tử trên mạng.',
            en: 'Decree 147/2024/ND-CP — Management of Internet services and online video games.',
          },
        },
      ],
    },
    {
      id: 'fct-gross-up-tax-burden',
      category: 'fct_tax',
      severity: 'high',
      mode: 'risk_pattern',
      title: {
        vi: 'Thuế nhà thầu (FCT): Điều khoản Net-of-Tax / Gross-up đẩy toàn bộ thuế nhà thầu sang bên VN',
        en: 'FCT Withholding Tax: Net-of-tax / gross-up shifts full Vietnam FCT burden to local payer',
      },
      match: {
        any_phrases: [
          'net of all taxes',
          'free and clear of any withholding',
          'gross up',
          'gross-up',
          'withholding tax shall be borne by customer',
          'withholding tax shall be borne by licensee',
          'không bao gồm thuế nhà thầu',
          'bên mua chịu toàn bộ thuế nhà thầu',
          'bên sử dụng chịu toàn bộ thuế nhà thầu',
          'giá net chưa bao gồm thuế nhà thầu',
        ],
        unless_any_phrases: [
          'inclusive of vietnam withholding tax',
          'inclusive of fct',
          'deduct applicable vietnam withholding tax',
          'đã bao gồm thuế nhà thầu',
          'khấu trừ thuế nhà thầu theo quy định',
        ],
      },
      risk_summary: {
        vi: 'Điều khoản gross-up làm tăng thực tế chi phí bản quyền/dịch vụ xuyên biên giới (CIT 5%–10% + VAT 5% tùy bản chất phần mềm/royalty) và có thể phát sinh rủi ro chi phí không được trừ nếu không quy định rõ trách nhiệm nộp thay.',
        en: 'A gross-up/net-of-tax clause materially inflates cross-border royalty/service costs (5%–10% CIT + 5% VAT depending on software/royalty classification) and requires careful DTA and CIT deductibility review.',
      },
      redline_suggestion: {
        vi: 'Đề xuất: "Mọi khoản phí đã bao gồm Thuế Nhà Thầu Nước Ngoài (FCT) tại Việt Nam; Bên Việt Nam được quyền khấu trừ FCT theo Thông tư 103/2014/TT-BTC và cung cấp chứng từ nộp thuế cho Bên Nước Ngoài để khấu trừ theo Hiệp định tránh đánh thuế hai lần (DTA)."',
        en: 'Propose: "All fees are inclusive of Vietnam Foreign Contractor Tax (FCT); the Vietnam entity may withhold applicable FCT under Circular 103/2014/TT-BTC and provide official tax payment receipts for foreign tax credit / DTA relief."',
      },
      checklist: {
        vi: [
          'Phân loại chính xác bản quyền (royalty — CIT 10%) vs dịch vụ phần mềm/SaaS (CIT 5%, kiểm tra miễn VAT phần mềm).',
          'Yêu cầu giấy chứng nhận cư trú thuế (TRC) nếu áp dụng miễn/giảm theo DTA.',
          'Xác nhận rõ giá hợp đồng là Gross hay Net trước khi ký.',
        ],
        en: [
          'Classify royalty (10% CIT) vs software/SaaS service (5% CIT, verify software VAT exemption).',
          'Request Tax Residency Certificate (TRC) where Double Taxation Agreement relief applies.',
          'Explicitly confirm gross vs net pricing and tax-receipt delivery obligations.',
        ],
      },
      statutory_refs: [
        {
          doc_number: '103/2014/TT-BTC',
          article: 'Điều 1',
          canonical_uri: 'vn/tt/2014/103-2014-tt-btc',
          note: {
            vi: 'Thông tư 103/2014/TT-BTC — Hướng dẫn nghĩa vụ thuế áp dụng đối với tổ chức, cá nhân nước ngoài (FCT).',
            en: 'Circular 103/2014/TT-BTC — Foreign Contractor Withholding Tax (FCT) guidance.',
          },
        },
      ],
    },
    {
      id: 'pdpa-legacy-decree-13-or-missing-transfer-safeguard',
      category: 'pdpa',
      severity: 'high',
      mode: 'missing_safeguard',
      title: {
        vi: 'PDPA: Tham chiếu cũ NĐ 13/2023/NĐ-CP hoặc thiếu cơ chế DPIA/TIA chuyển dữ liệu xuyên biên giới',
        en: 'PDPA: Legacy Decree 13/2023/ND-CP reference or missing cross-border transfer (TIA/DPIA) safeguard',
      },
      match: {
        any_phrases: [
          'personal data',
          'data processing',
          'data protection',
          'decree 13',
          '13/2023/nđ-cp',
          '13/2023/nd-cp',
          'dữ liệu cá nhân',
          'bảo vệ dữ liệu cá nhân',
          'chuyển dữ liệu ra nước ngoài',
          'cross-border transfer',
        ],
        unless_any_phrases: [
          '91/2025/qh15',
          '356/2025/nđ-cp',
          '356/2025/nd-cp',
          'đánh giá tác động chuyển dữ liệu',
          'transfer impact assessment',
          'data protection impact assessment',
        ],
      },
      risk_summary: {
        vi: 'Điều khoản dữ liệu cá nhân chưa cập nhật khung pháp lý mới (Luật Bảo vệ dữ liệu cá nhân 91/2025/QH15 & Nghị định 356/2025/NĐ-CP thay thế/kế thừa NĐ 13/2023/NĐ-CP) hoặc thiếu nghĩa vụ phối hợp lập hồ sơ DPIA/TIA và thông báo sự cố 72 giờ.',
        en: 'Personal data clause omits updated Vietnam PDPA framework (Law 91/2025/QH15 & Decree 356/2025/ND-CP superseding/transitioning from Decree 13/2023/ND-CP) or lacks DPIA/TIA cross-border transfer and 72-hour breach-notification duties.',
      },
      redline_suggestion: {
        vi: 'Bổ sung: "Các Bên tuân thủ Luật Bảo vệ dữ liệu cá nhân 91/2025/QH15 và Nghị định 356/2025/NĐ-CP (cùng các quy định chuyển tiếp từ NĐ 13/2023/NĐ-CP nếu áp dụng), phối hợp lập hồ sơ Đánh giá tác động xử lý/chuyển dữ liệu ra nước ngoài (DPIA/TIA) và thông báo sự cố dữ liệu trong vòng 72 giờ."',
        en: 'Add: "Each Party shall comply with Vietnam Personal Data Protection Law 91/2025/QH15 and Decree 356/2025/ND-CP (including applicable transitional rules from Decree 13/2023/ND-CP), cooperate on DPIA/TIA filings for cross-border transfers, and notify personal data breaches within 72 hours."',
      },
      checklist: {
        vi: [
          'Cập nhật trích dẫn từ NĐ 13/2023/NĐ-CP sang Luật 91/2025/QH15 và NĐ 356/2025/NĐ-CP (kiểm tra hiệu lực qua API).',
          'Phân định rõ vai trò Bên Kiểm soát dữ liệu (Controller) và Bên Xử lý dữ liệu (Processor).',
          'Bổ sung nghĩa vụ hỗ trợ hồ sơ DPIA/TIA và thông báo vi phạm dữ liệu trong 72 giờ.',
        ],
        en: [
          'Update legacy Decree 13/2023/ND-CP citations to Law 91/2025/QH15 & Decree 356/2025/ND-CP (verify via API).',
          'Clarify Data Controller vs Data Processor roles and sub-processor approval.',
          'Include DPIA/TIA filing cooperation and 72-hour personal data breach notification.',
        ],
      },
      statutory_refs: [
        {
          doc_number: '91/2025/QH15',
          article: 'Điều 1',
          canonical_uri: 'vn/luat/2025/91-2025-qh15',
          note: {
            vi: 'Luật Bảo vệ dữ liệu cá nhân 2025 — Xác minh hiệu lực qua DOS Legal API.',
            en: 'Personal Data Protection Law 2025 — Verify operative status via DOS Legal API.',
          },
        },
        {
          doc_number: '356/2025/NĐ-CP',
          article: 'Điều 1',
          canonical_uri: 'vn/nd/2025/356-2025-nd-cp',
          note: {
            vi: 'Nghị định 356/2025/NĐ-CP — Quy định chi tiết thi hành Luật Bảo vệ dữ liệu cá nhân.',
            en: 'Decree 356/2025/ND-CP — Implementing regulations for the Personal Data Protection Law.',
          },
        },
      ],
    },
    {
      id: 'ip-background-foreground-assignment-risk',
      category: 'ip_ownership',
      severity: 'high',
      mode: 'risk_pattern',
      title: {
        vi: 'Sở hữu trí tuệ (IP): Chuyển giao toàn bộ IP gồm cả Background IP / công cụ có sẵn',
        en: 'IP Ownership: Broad IP assignment sweeping in pre-existing Background IP / tools',
      },
      match: {
        any_phrases: [
          'all intellectual property rights shall vest exclusively',
          'assigns all intellectual property including pre-existing',
          'chuyển giao toàn bộ quyền sở hữu trí tuệ bao gồm tài sản có sẵn',
          'toàn bộ quyền sở hữu trí tuệ thuộc sở hữu độc quyền',
          'all source code and tools shall be owned by',
        ],
        unless_any_phrases: [
          'retains its background ip',
          'retains all background ip',
          'retains ownership of its background ip',
          'background ip remains',
          'pre-existing ip remains',
          'bảo lưu quyền sở hữu trí tuệ nền tảng',
          'quyền sở hữu trí tuệ nền tảng vẫn thuộc',
          'tài sản trí tuệ có sẵn vẫn thuộc',
        ],
      },
      risk_summary: {
        vi: 'Điều khoản chuyển giao IP quá rộng có thể vô tình chuyển nhượng cả mã nguồn nền tảng (Background IP), thư viện dùng chung và công cụ phát triển sẵn có của doanh nghiệp.',
        en: 'An overly broad IP assignment can inadvertently transfer pre-existing Background IP, reusable SDKs, and internal developer tooling.',
      },
      redline_suggestion: {
        vi: 'Đề xuất: "Mỗi Bên bảo lưu toàn quyền sở hữu đối với Quyền Sở Hữu Trí Tuệ Nền Tảng (Background IP) có trước hoặc phát triển độc lập ngoài Hợp đồng; chỉ các sản phẩm bàn giao tùy chỉnh (Foreground IP) được chuyển giao sau khi thanh toán đủ."',
        en: 'Propose: "Each Party retains exclusive ownership of its Background IP created prior to or independently of this Agreement; only custom Deliverables (Foreground IP) are assigned upon full payment."',
      },
      checklist: {
        vi: [
          'Tách bạch Background IP (bảo lưu quyền sở hữu, chỉ cấp quyền sử dụng giới hạn) và Foreground IP.',
          'Gắn thời điểm chuyển giao Foreground IP với nghĩa vụ thanh toán đầy đủ.',
          'Kiểm tra quy định quyền nhân thân không thể chuyển nhượng theo Luật Sở hữu trí tuệ.',
        ],
        en: [
          'Separate Background IP (retained, licensed solely as embedded) from custom Foreground IP.',
          'Condition Foreground IP assignment on receipt of full payment.',
          'Account for non-assignable moral rights under Vietnam IP Law.',
        ],
      },
      statutory_refs: [
        {
          doc_number: '50/2005/QH11',
          article: 'Điều 45',
          canonical_uri: 'vn/luat/2005/50-2005-qh11',
          note: {
            vi: 'Luật Sở hữu trí tuệ (đã sửa đổi 2009, 2019, 2022) — Chuyển nhượng quyền tác giả/IP.',
            en: 'Intellectual Property Law (as amended 2009, 2019, 2022) — IP assignment rules.',
          },
        },
      ],
    },
    {
      id: 'commercial-penalty-exceeds-8-percent-cap',
      category: 'governing_law_arbitration',
      severity: 'high',
      mode: 'risk_pattern',
      title: {
        vi: 'Luật Thương mại VN: Mức phạt vi phạm vượt trần 8% (Điều 301 Luật Thương mại 2005)',
        en: 'Vietnam Commercial Law: Contractual penalty exceeds statutory 8% cap (Art. 301)',
      },
      match: {
        any_phrases: [
          'phạt vi phạm 10%',
          'phạt vi phạm 12%',
          'phạt vi phạm 15%',
          'phạt vi phạm 20%',
          'phạt vi phạm 25%',
          'phạt vi phạm 30%',
          'penalty of 10%',
          'penalty of 15%',
          'penalty of 20%',
          'liquidated damages of 20%',
          'mức phạt 10%',
          'mức phạt 15%',
          'mức phạt 20%',
        ],
        numeric_percent_above: {
          threshold: 8,
          context_phrases: [
            'phạt vi phạm',
            'mức phạt',
            'tiền phạt',
            'bị phạt',
            'phạt',
            'penalty',
            'liquidated damages',
          ],
        },
        unless_any_phrases: [
          'không quá 8%',
          'tối đa 8%',
          'capped at 8%',
          'not exceed 8%',
          'not exceeding 8%',
        ],
      },
      risk_summary: {
        vi: 'Theo Điều 301 Luật Thương mại 36/2005/QH11, mức phạt vi phạm hợp đồng thương mại không được vượt quá 8% giá trị phần nghĩa vụ hợp đồng bị vi phạm (trừ ngoại lệ luật định như giám định/xây dựng vốn nhà nước). Phần vượt quá 8% có nguy cơ bị Tòa án/Trọng tài tuyên vô hiệu.',
        en: 'Under Article 301 of Vietnam Commercial Law 36/2005/QH11, contractual penalties for commercial breaches are capped at 8% of the value of the breached obligation; excess penalty amounts risk invalidation by Vietnamese courts or tribunals.',
      },
      redline_suggestion: {
        vi: 'Đề xuất: "Mức phạt vi phạm đối với mỗi hành vi vi phạm nghĩa vụ theo Hợp đồng này là tối đa 8% giá trị phần nghĩa vụ hợp đồng bị vi phạm theo Điều 301 Luật Thương mại 2005, không ảnh hưởng đến quyền yêu cầu bồi thường thiệt hại thực tế."',
        en: 'Propose: "Contractual penalty for any breach shall not exceed 8% of the value of the breached contractual obligation pursuant to Article 301 of Vietnam Commercial Law 2005, without prejudice to recovery of proven actual damages."',
      },
      checklist: {
        vi: [
          'Điều chỉnh mức phạt vi phạm về tối đa 8% giá trị phần nghĩa vụ bị vi phạm.',
          'Tách rõ điều khoản phạt vi phạm (penalty) và bồi thường thiệt hại thực tế (damages).',
          'Kiểm tra điều khoản Trọng tài (VIAC/SIAC) và Luật áp dụng phù hợp.',
        ],
        en: [
          'Cap commercial breach penalties at 8% of the breached obligation value.',
          'Separate contractual penalty from actual damages recovery.',
          'Confirm governing law and arbitration seat (e.g., VIAC / SIAC) enforceability in Vietnam.',
        ],
      },
      statutory_refs: [
        {
          doc_number: '36/2005/QH11',
          article: 'Điều 301',
          canonical_uri: 'vn/luat/2005/36-2005-qh11',
          note: {
            vi: 'Luật Thương mại 2005 — Mức phạt vi phạm tối đa 8% giá trị phần nghĩa vụ bị vi phạm.',
            en: 'Commercial Law 2005 — Statutory 8% cap on commercial breach penalties.',
          },
        },
      ],
    },
  ],
};

/**
 * Normalizes text for linear-time phrase matching (lowercase, NFC, collapsed spaces).
 * Also produces a Vietnamese diacritic-folded copy so accented and unaccented queries match reliably.
 *
 * @param {string} raw
 * @return {{ normalized: string, folded: string }}
 */
function preparePlaybookText_(raw) {
  const normalized = String(raw || '')
    .normalize('NFC')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
  const folded = normalized
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd');
  return { normalized: normalized, folded: folded };
}

/**
 * Linear-time substring phrase matcher (zero catastrophic backtracking / ReDoS-safe).
 *
 * @param {{ normalized: string, folded: string }} prepared
 * @param {string} phrase
 * @return {boolean}
 */
function matchPlaybookPhrase_(prepared, phrase) {
  if (!phrase || typeof phrase !== 'string') {
    return false;
  }
  const p = preparePlaybookText_(phrase);
  if (!p.normalized) {
    return false;
  }
  if (prepared.normalized.indexOf(p.normalized) !== -1) {
    return true;
  }
  // If phrase is pure ASCII/folded, also check folded text
  if (p.normalized === p.folded && prepared.folded.indexOf(p.folded) !== -1) {
    return true;
  }
  return false;
}

/**
 * Splits contract text into bounded clauses/sentences for localized screening.
 *
 * @param {string} text
 * @return {Array<{ raw: string, normalized: string, folded: string }>}
 */
function splitPlaybookClauses_(text) {
  // Split on newlines, ; ! ?, and periods EXCEPT decimal/thousands periods between two digits (e.g. 1.000, 8.5)
  const rawChunks = String(text || '').split(/(?:\r?\n)+|[;!?]+|(?<!\d)\.(?!\d)|(?<=\d)\.(?!\d)|(?<!\d)\.(?=\d)/);
  const clauses = [];
  for (let i = 0; i < rawChunks.length; i += 1) {
    const trimmed = rawChunks[i].trim();
    if (!trimmed) {
      continue;
    }
    const prep = preparePlaybookText_(trimmed);
    clauses.push({
      raw: trimmed,
      normalized: prep.normalized,
      folded: prep.folded,
    });
  }
  return clauses;
}

const NON_PENALTY_TERM_GLOBAL_RE =
  /(?:bồi\s+thường|thiệt\s+hại|lãi\s*suất|lãi\s+(?:chậm|quá\s+hạn)|tiền\s+lãi|\bvat\b|\bgtgt\b|thuế|đặt\s+cọc|\bdeposit\b|(?<!liquidated\s)\bdamages\b|\binterest\b|\btax\b|\bdiscount\b|chiết\s+khấu)/gi;
const PENALTY_TERM_GLOBAL_RE =
  /(?:phạt\s+vi\s+phạm|mức\s+phạt|tiền\s+phạt|bị\s+phạt|phạt|\bpenalty\b|\bliquidated\s+damages\b)/gi;
const PENALTY_AFTER_PCT_RE =
  /^\s*(?:contractual\s+)?(?:penalty|liquidated\s+damages|tiền\s+phạt|phạt\s+vi\s+phạm|phạt(?=\s|[.,;!?]|$))/i;
const SUBCLAUSE_BOUNDARY_ACCENTED_RE =
  /(?:[.,;!?\n]|\b(?:but|however|except)\b|(?:^|\s)(?:nhưng|tuy\s+nhiên|ngoại\s+trừ)(?=\s|$)|(?:\band\s+(?:shall|must|will)\b|(?:^|\s)và\s+(?:phải|có\s+nghĩa\s+vụ)(?=\s|$)))/i;
const NEGATED_SAFEGUARD_ACCENTED_SUBCLAUSE_RE =
  /(?:^|[\s:(])(?:not|never|without|no\s+obligation|need\s+not|shall\s+not|does\s+not|do\s+not|is\s+not|are\s+not|không|chưa|miễn\s+nghĩa\s+vụ)(?=\s|$)/i;
const PENALTY_PREDICATE_BREAK_RE =
  /(?:^|\s)(?:và|and)\s+(?:bên\s+[ab]\s+|party\s+[ab]\s+|customer\s+|buyer\s+|khách\s+hàng\s+|người\s+mua\s+)?(?:phải\s+|shall\s+|will\s+)?(?:thanh\s+toán|trả|pay|pays)\b/i;

/**
 * Checks whether a phrase appears in prepared text WITHOUT being negated within the
 * same sub-clause (using accented NFC text so `những` never merges with `nhưng` and
 * `chứa` never merges with `chưa`, and ending negation scope at coordinated new obligations).
 *
 * @param {{ normalized: string, folded: string }} prepared
 * @param {string} phrase
 * @return {boolean}
 */
function matchUnnegatedSafeguardPhrase_(prepared, phrase) {
  if (!phrase || typeof phrase !== 'string') {
    return false;
  }
  const p = preparePlaybookText_(phrase);
  if (!p.normalized) {
    return false;
  }
  const accentedHaystack = prepared.normalized;
  const searchInFolded = p.normalized === p.folded && accentedHaystack.indexOf(p.normalized) === -1;
  const haystack = searchInFolded ? prepared.folded : accentedHaystack;
  const needle = searchInFolded ? p.folded : p.normalized;
  let idx = haystack.indexOf(needle);
  while (idx !== -1) {
    // Use accented slice at the same character offset when available so Vietnamese diacritics are preserved
    const rawWindow = accentedHaystack.slice(Math.max(0, idx - 80), idx);
    const parts = rawWindow.split(SUBCLAUSE_BOUNDARY_ACCENTED_RE);
    const subclausePrefix = parts[parts.length - 1] || '';
    if (!NEGATED_SAFEGUARD_ACCENTED_SUBCLAUSE_RE.test(subclausePrefix)) {
      return true;
    }
    idx = haystack.indexOf(needle, idx + needle.length);
  }
  return false;
}

/**
 * Checks whether a clause contains a penalty percentage strictly above threshold,
 * binding each percentage to its nearest context so compliant clauses with non-penalty
 * percentages (e.g. "Phạt vi phạm 8% và bồi thường 100% thiệt hại thực tế") do NOT false-positive.
 *
 * @param {{ raw: string, normalized: string, folded: string }} clause
 * @param {{ threshold: number, context_phrases: string[] }} spec
 * @return {string[]}
 */
function findLastMatchEnd_(str, globalRe) {
  globalRe.lastIndex = 0;
  let lastEnd = -1;
  let m;
  while ((m = globalRe.exec(str)) !== null) {
    lastEnd = m.index + m[0].length;
  }
  return lastEnd;
}

function matchNumericPercentAbove_(clause, spec) {
  if (!spec || typeof spec.threshold !== 'number' || !Array.isArray(spec.context_phrases)) {
    return [];
  }
  const hits = [];
  const pctRe = /(\d+(?:[.,]\d+)?)\s*(?:%|phần\s+trăm|percent)/gi;
  let m;
  while ((m = pctRe.exec(clause.raw)) !== null) {
    const val = Number(m[1].replace(',', '.'));
    if (!Number.isFinite(val) || val <= spec.threshold) {
      continue;
    }
    // Strip parenthesized exclusions like "(không bao gồm bồi thường thiệt hại)" and split on new payment predicates
    const rawBefore = clause.raw.slice(0, m.index).replace(/\([^)]*\)/g, ' ');
    const predParts = rawBefore.split(PENALTY_PREDICATE_BREAK_RE);
    const before = predParts[predParts.length - 1] || '';
    const after = clause.raw.slice(m.index + m[0].length, m.index + m[0].length + 40);
    const hasPenaltyAfter = PENALTY_AFTER_PCT_RE.test(after);
    const lastPenaltyEnd = findLastMatchEnd_(before, PENALTY_TERM_GLOBAL_RE);
    const lastNonPenaltyEnd = findLastMatchEnd_(before, NON_PENALTY_TERM_GLOBAL_RE);
    if (hasPenaltyAfter) {
      hits.push(m[0].trim());
      continue;
    }
    if (lastPenaltyEnd === -1 || lastNonPenaltyEnd > lastPenaltyEnd) {
      continue;
    }
    hits.push(m[0].trim());
  }
  return hits;
}

/**
 * Fail-closed validator for a Corporate Legal Playbook object matching
 * `examples/word-addin/playbooks/playbook.schema.json`.
 *
 * @param {Object} playbook
 * @return {{ ok: boolean, errors: string[] }}
 */
function validatePlaybookSchema(playbook) {
  const errors = [];
  if (!playbook || typeof playbook !== 'object') {
    return { ok: false, errors: ['Playbook must be a non-null object.'] };
  }
  if (playbook.schema_version !== '1.0.0') {
    errors.push('schema_version must be "1.0.0".');
  }
  if (typeof playbook.id !== 'string' || !/^[a-z0-9][a-z0-9-]{1,63}$/.test(playbook.id)) {
    errors.push('Invalid playbook id.');
  }
  if (typeof playbook.version !== 'string' || !/^\d+\.\d+\.\d+$/.test(playbook.version)) {
    errors.push('Invalid playbook semver version.');
  }
  if (!playbook.disclaimers || typeof playbook.disclaimers.vi !== 'string' || typeof playbook.disclaimers.en !== 'string') {
    errors.push('Playbook must include bilingual vi/en disclaimers.');
  }
  if (!Array.isArray(playbook.categories) || playbook.categories.length === 0) {
    errors.push('Playbook must declare at least one category.');
  } else {
    for (let i = 0; i < playbook.categories.length; i += 1) {
      if (PLAYBOOK_ALLOWED_CATEGORIES.indexOf(playbook.categories[i]) === -1) {
        errors.push('Unknown category: ' + String(playbook.categories[i]));
      }
    }
  }
  if (!Array.isArray(playbook.rules) || playbook.rules.length === 0) {
    errors.push('Playbook must include at least one rule.');
  } else {
    const seenIds = {};
    for (let r = 0; r < playbook.rules.length; r += 1) {
      const rule = playbook.rules[r];
      if (!rule || typeof rule !== 'object') {
        errors.push('Rule #' + r + ' is invalid.');
        continue;
      }
      if (typeof rule.id !== 'string' || !/^[a-z0-9][a-z0-9-]{2,63}$/.test(rule.id)) {
        errors.push('Invalid rule.id at index ' + r);
      } else if (seenIds[rule.id]) {
        errors.push('Duplicate rule.id: ' + rule.id);
      } else {
        seenIds[rule.id] = true;
      }
      if (PLAYBOOK_ALLOWED_CATEGORIES.indexOf(rule.category) === -1) {
        errors.push('Invalid category in rule ' + rule.id);
      }
      if (PLAYBOOK_ALLOWED_SEVERITIES.indexOf(rule.severity) === -1) {
        errors.push('Invalid severity in rule ' + rule.id);
      }
      if (PLAYBOOK_ALLOWED_MODES.indexOf(rule.mode) === -1) {
        errors.push('Invalid mode in rule ' + rule.id);
      }
      if (!rule.match || !Array.isArray(rule.match.any_phrases) || rule.match.any_phrases.length === 0) {
        errors.push('Rule ' + rule.id + ' must have non-empty match.any_phrases.');
      }
      if (!rule.title || !rule.title.vi || !rule.title.en) {
        errors.push('Rule ' + rule.id + ' missing bilingual title.');
      }
      if (!rule.redline_suggestion || !rule.redline_suggestion.vi || !rule.redline_suggestion.en) {
        errors.push('Rule ' + rule.id + ' missing bilingual redline_suggestion.');
      }
      if (!rule.checklist || !Array.isArray(rule.checklist.vi) || !Array.isArray(rule.checklist.en)) {
        errors.push('Rule ' + rule.id + ' missing bilingual checklist.');
      }
    }
  }
  return { ok: errors.length === 0, errors: errors };
}

/**
 * Returns the embedded Vietnam Corporate Legal Playbook ruleset.
 *
 * @return {Object}
 */
function getDefaultDocsPlaybook() {
  return VN_CORPORATE_DOCS_PLAYBOOK;
}

/**
 * Evaluates contract text against the Corporate Legal Playbook offline.
 * Fail-closed: rejects invalid playbook schemas and marks truncated inputs with `INCOMPLETE`
 * when no findings are raised so oversized documents never produce a false-clean "CLEAR".
 *
 * @param {string} text Contract text to review.
 * @param {{ lang?: 'vi' | 'en', categories?: string[], playbook?: Object }} [options]
 * @return {Object}
 */
function evaluateDocsPlaybook(text, options) {
  const opts = options && typeof options === 'object' ? options : {};
  const locale = opts.lang === 'en' ? 'en' : 'vi';
  const playbook = opts.playbook || VN_CORPORATE_DOCS_PLAYBOOK;

  const schemaCheck = validatePlaybookSchema(playbook);
  if (!schemaCheck.ok) {
    throw new Error('Playbook schema validation failed: ' + schemaCheck.errors.join('; '));
  }

  const rawText = typeof text === 'string' ? text.normalize('NFC') : '';
  if (!rawText.trim()) {
    throw new Error(
      locale === 'en'
        ? 'Contract text cannot be empty for Playbook evaluation.'
        : 'Nội dung hợp đồng không được để trống khi chạy Playbook.'
    );
  }
  const truncated = rawText.length > MAX_PLAYBOOK_TEXT_LENGTH || opts.inputTruncated === true;
  const boundedText = rawText.length > MAX_PLAYBOOK_TEXT_LENGTH ? rawText.slice(0, MAX_PLAYBOOK_TEXT_LENGTH) : rawText;

  const categoryFilter =
    Array.isArray(opts.categories) && opts.categories.length > 0 ? opts.categories : null;
  const activeRules = playbook.rules.filter(function (rule) {
    return !categoryFilter || categoryFilter.indexOf(rule.category) !== -1;
  });

  const clauses = splitPlaybookClauses_(boundedText);
  const fullPrepared = preparePlaybookText_(boundedText);

  const findings = [];
  const passedRules = [];

  for (let i = 0; i < activeRules.length; i += 1) {
    const rule = activeRules[i];
    const anyPhrases = rule.match.any_phrases || [];
    const unlessPhrases = rule.match.unless_any_phrases || [];
    const numericSpec = rule.match.numeric_percent_above || null;

    const triggeringClauses = [];
    for (let c = 0; c < clauses.length; c += 1) {
      const clause = clauses[c];
      const matched = [];
      for (let p = 0; p < anyPhrases.length; p += 1) {
        if (matchPlaybookPhrase_(clause, anyPhrases[p])) {
          matched.push(anyPhrases[p]);
        }
      }
      let hasNumericHit = false;
      if (numericSpec) {
        const numHits = matchNumericPercentAbove_(clause, numericSpec);
        if (numHits.length > 0) {
          hasNumericHit = true;
          for (let nh = 0; nh < numHits.length; nh += 1) {
            if (matched.indexOf(numHits[nh]) === -1) {
              matched.push(numHits[nh]);
            }
          }
        }
      }
      if (matched.length > 0) {
        triggeringClauses.push({ idx: c, phrases: matched, hasNumericHit: hasNumericHit });
      }
    }

    if (triggeringClauses.length === 0) {
      continue;
    }

    if (rule.mode === 'missing_safeguard') {
      const safeguards = [];
      for (let u = 0; u < unlessPhrases.length; u += 1) {
        if (matchUnnegatedSafeguardPhrase_(fullPrepared, unlessPhrases[u])) {
          safeguards.push(unlessPhrases[u]);
        }
      }
      if (safeguards.length > 0) {
        passedRules.push({
          ruleId: rule.id,
          category: rule.category,
          title: rule.title[locale],
          matchedSafeguards: safeguards,
        });
        continue;
      }

      const firstTrigger = triggeringClauses[0];
      findings.push({
        ruleId: rule.id,
        category: rule.category,
        severity: rule.severity,
        mode: rule.mode,
        title: rule.title[locale],
        matchedPhrases: firstTrigger.phrases,
        matchedExcerpt: clauses[firstTrigger.idx].raw.slice(0, 320),
        riskSummary: rule.risk_summary[locale],
        redlineSuggestion: rule.redline_suggestion[locale],
        checklist: rule.checklist[locale].slice(),
        statutoryRefs: (rule.statutory_refs || []).map(function (ref) {
          return {
            doc_number: ref.doc_number,
            article: ref.article || '',
            canonical_uri: ref.canonical_uri || '',
            note: ref.note ? ref.note[locale] : '',
          };
        }),
      });
      continue;
    }

    // risk_pattern: safeguard must exist inside the same triggering clause
    let firstUnguarded = null;
    const foundSafeguards = [];
    for (let t = 0; t < triggeringClauses.length; t += 1) {
      const trig = triggeringClauses[t];
      const clause = clauses[trig.idx];
      let guarded = false;
      if (!trig.hasNumericHit) {
        for (let u = 0; u < unlessPhrases.length; u += 1) {
          if (matchUnnegatedSafeguardPhrase_(clause, unlessPhrases[u])) {
            guarded = true;
            if (foundSafeguards.indexOf(unlessPhrases[u]) === -1) {
              foundSafeguards.push(unlessPhrases[u]);
            }
          }
        }
      }
      if (!guarded && !firstUnguarded) {
        firstUnguarded = trig;
      }
    }

    if (!firstUnguarded) {
      passedRules.push({
        ruleId: rule.id,
        category: rule.category,
        title: rule.title[locale],
        matchedSafeguards: foundSafeguards,
      });
      continue;
    }

    findings.push({
      ruleId: rule.id,
      category: rule.category,
      severity: rule.severity,
      mode: rule.mode,
      title: rule.title[locale],
      matchedPhrases: firstUnguarded.phrases,
      matchedExcerpt: clauses[firstUnguarded.idx].raw.slice(0, 320),
      riskSummary: rule.risk_summary[locale],
      redlineSuggestion: rule.redline_suggestion[locale],
      checklist: rule.checklist[locale].slice(),
      statutoryRefs: (rule.statutory_refs || []).map(function (ref) {
        return {
          doc_number: ref.doc_number,
          article: ref.article || '',
          canonical_uri: ref.canonical_uri || '',
          note: ref.note ? ref.note[locale] : '',
        };
      }),
    });
  }

  findings.sort(function (a, b) {
    const oa = PLAYBOOK_SEVERITY_ORDER[a.severity] !== undefined ? PLAYBOOK_SEVERITY_ORDER[a.severity] : 9;
    const ob = PLAYBOOK_SEVERITY_ORDER[b.severity] !== undefined ? PLAYBOOK_SEVERITY_ORDER[b.severity] : 9;
    return oa - ob;
  });

  const highCount = findings.filter(function (f) { return f.severity === 'high'; }).length;
  const mediumCount = findings.filter(function (f) { return f.severity === 'medium'; }).length;
  const lowCount = findings.filter(function (f) { return f.severity === 'low'; }).length;
  const overallRisk =
    highCount > 0
      ? 'HIGH'
      : mediumCount > 0
      ? 'MEDIUM'
      : lowCount > 0
      ? 'LOW'
      : truncated
      ? 'INCOMPLETE'
      : 'CLEAR';

  return {
    playbookId: playbook.id,
    playbookVersion: playbook.version,
    playbookName: playbook.name[locale],
    lang: locale,
    truncated: truncated,
    summary: {
      totalRulesEvaluated: activeRules.length,
      matchedCount: findings.length,
      passedCount: passedRules.length,
      highCount: highCount,
      mediumCount: mediumCount,
      lowCount: lowCount,
      overallRisk: overallRisk,
    },
    findings: findings,
    passedRules: passedRules,
    disclaimer: playbook.disclaimers[locale],
  };
}

/**
 * Formats a secret-redacted plain-text Google Docs review note summarizing
 * Playbook findings, redline suggestions, and mandatory non-professional-advice disclaimer.
 *
 * @param {Object} evaluation
 * @param {'vi' | 'en'} [lang]
 * @return {string}
 */
function formatPlaybookReviewNote(evaluation, lang) {
  const locale = lang === 'en' || (!lang && evaluation && evaluation.lang === 'en') ? 'en' : 'vi';
  const overall = evaluation && evaluation.summary ? evaluation.summary.overallRisk : 'CLEAR';
  const pbId = evaluation && evaluation.playbookId ? evaluation.playbookId : 'vn-corporate-tech-game';
  const lines = [];
  lines.push(
    locale === 'en'
      ? '[DOS.AI Playbook Review (' + pbId + ') — Overall Risk: ' + overall + ']'
      : '[Rà soát Playbook DOS.AI (' + pbId + ') — Mức rủi ro: ' + overall + ']'
  );

  const findings = evaluation && Array.isArray(evaluation.findings) ? evaluation.findings : [];
  const cap = 5;
  for (let i = 0; i < Math.min(findings.length, cap); i += 1) {
    const f = findings[i];
    lines.push('• [' + String(f.severity || 'medium').toUpperCase() + '] ' + f.title + ' -> ' + f.redlineSuggestion);
  }
  if (findings.length > cap) {
    lines.push(
      locale === 'en'
        ? '... and ' + (findings.length - cap) + ' more finding(s) in the DOS.AI Sidebar.'
        : '... và còn ' + (findings.length - cap) + ' phát hiện khác trong Sidebar DOS.AI.'
    );
  }
  if (evaluation && evaluation.truncated) {
    lines.push(
      locale === 'en'
        ? 'Warning: Input exceeded 20,000 characters and was truncated; split long documents to review remaining clauses.'
        : 'Cảnh báo: Văn bản vượt quá 20.000 ký tự nên đã bị cắt ngắn; hãy chia nhỏ tài liệu để rà soát phần còn lại.'
    );
  }
  if (findings.length === 0) {
    lines.push(
      locale === 'en'
        ? 'No playbook redline triggers matched the selected clause.'
        : 'Không phát hiện điều khoản rủi ro theo Playbook trong đoạn chọn.'
    );
  }
  lines.push(DOCS_LEGAL_DISCLAIMERS[locale]);
  const raw = lines.join('\n');
  return typeof redactSecrets_ === 'function' ? redactSecrets_(raw) : raw;
}
