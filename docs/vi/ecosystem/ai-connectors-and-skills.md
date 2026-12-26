# AI Connectors & 20 Agent Skills

Hệ sinh thái `DOS/Luat` cung cấp **17+ AI Connectors** dựng sẵn để kết nối máy chủ MCP `https://api.dos.ai/mcp/law` (`MCP 2025-03-26`, 22 công cụ) vào hầu hết nền tảng AI Web/Mobile, IDE, CLI hiện đại, kết hợp cùng **20 Agent Skills pháp lý Việt Nam** chuẩn hóa quy trình tư duy chống bịa đặt cho AI Agent.

---

## 1. 17+ AI Connectors & Danh bạ MCP

### A. Nền tảng Web, Mobile & Enterprise AI
- **Claude.ai (Web & Mobile):** Kết nối 1-chạm qua `DOS.Me` OAuth 2.1 tại `https://api.dos.ai/mcp/law` (xem [Kết nối AI 1-chạm](../luat-app/ket-noi-ai-mot-cham.md)).
- **ChatGPT Connector, OpenAI Apps & Responses MCP:** Hỗ trợ Remote MCP OAuth và Custom GPT Actions 14 thao tác (gồm HS/FTA & TTHC) tại [`connectors/chatgpt/`](https://github.com/DOS/Luat/tree/main/connectors/chatgpt) và [`connectors/openai-apps/`](https://github.com/DOS/Luat/tree/main/connectors/openai-apps).
- **Gemini Function Calling, CLI Extension & Vertex AI:** Schema Gemini Function Calling & Vertex AI (`function-declarations.json`, `vertex-ai-tools.json`) cùng gói mở rộng Gemini CLI dựng sẵn tại [`connectors/gemini/`](https://github.com/DOS/Luat/tree/main/connectors/gemini) và [`connectors/gemini-extensions/`](https://github.com/DOS/Luat/tree/main/connectors/gemini-extensions).
- **Microsoft 365 Copilot Declarative Agent & Power Automate (`examples/power-automate-copilot/`):** Tác nhân khai báo M365 Copilot (`declarativeAgent.json`, `ai-plugin.json`, `openapi-copilot.json`) và Power Platform Custom Connector với 10 thao tác chỉ đọc khớp schema `docs/openapi-v1.yaml`, kèm rào chắn trích dẫn/độ trễ TTHC fail-closed và tách biệt nguồn VBHN tại [`examples/power-automate-copilot/`](https://github.com/DOS/Luat/tree/main/examples/power-automate-copilot).
- **Enterprise MCP Gateway Docker / Compose / Kubernetes (`examples/mcp-proxy-docker/`) & Helm Chart / Terraform Production Blueprint (`examples/mcp-proxy-helm-terraform/`):** Reverse-proxy gateway Streamable HTTP `MCP 2025-03-26` (22 công cụ) gia cố bảo mật (Node.js 22+ `node:22-alpine` non-root UID `10001`, Kubernetes `NetworkPolicy`, W3C `traceparent` + OTLP/HTTP JSON, probe `/healthz` & `/readyz`) tại [`examples/mcp-proxy-docker/`](https://github.com/DOS/Luat/tree/main/examples/mcp-proxy-docker), kèm Helm Chart v2 chuẩn Production (`Restricted` PSS, `values.schema.json`, `HPA`, `PDB`, `Ingress`, `ExternalSecret`) và module Terraform tái sử dụng tại [`examples/mcp-proxy-helm-terraform/`](https://github.com/DOS/Luat/tree/main/examples/mcp-proxy-helm-terraform).
- **Bộ Blueprint Trợ lý Pháp lý DOS Claw / OpenClaw & Phát tin Đa kênh (`examples/dosclaw-luat-agent-kit/`):** Bộ blueprint Node.js 20+ không phụ thuộc ngoài (`SOUL.md`, `AGENTS.md`, `config/dosclaw.json`, `config/mcp-tool-guardrails.json`, mẫu Telegram/Zalo/Facebook/Discord, CLI & harness Direct Agent Chat) kết hợp rào chắn 22 công cụ `MCP 2025-03-26` fail-closed với bộ sinh bản tin phát hành đa kênh (`draft` mặc định / `auto`), khóa idempotency theo phạm vi và ẩn bí mật JSON sâu tại [`examples/dosclaw-luat-agent-kit/`](https://github.com/DOS/Luat/tree/main/examples/dosclaw-luat-agent-kit).
- **Bộ công cụ JetBrains IDEs MCP & Kiểm toán Trích dẫn Ngoại vi (`examples/jetbrains-mcp-kit/`):** Bộ công cụ Node.js 20+ cho IntelliJ IDEA, WebStorm, PyCharm, GoLand, Rider, PhpStorm, CLion và RustRover gồm cấu hình 22 công cụ `MCP 2025-03-26` (`jetbrains/mcp.json`), External Tools XML (`DOS_Law_Tools.xml`), Live Templates ELI/AKN (`DOS_Law_Vietnamese_ELI.xml`) và `src/audit-file.mjs` tại [`examples/jetbrains-mcp-kit/`](https://github.com/DOS/Luat/tree/main/examples/jetbrains-mcp-kit).
- **Bộ Kiểm định Tương thích 22 Công cụ `MCP 2025-03-26` & Rào chắn AI Agent (`examples/mcp-conformance-harness/`):** CLI & thư viện Node.js 20+ không phụ thuộc ngoài kiểm định tương thích 1:1 với `mcp/tools.json` (**17 Free + 5 Paid**, gồm fallback schema chuẩn 1:1 khi chạy độc lập, kiểm định đệ quy từ khóa validation JSON Schema, báo cáo tràn độ sâu tối đa & chuẩn hóa bản đồ schema `$defs`/`definitions`) trên cả JSON và SSE Streamable HTTP (tách phản hồi chống trùng `id` SSE hai chiều), kiểm tra cấu trúc `EvidencePack`/VBHN/`#545`/TTHC DVCQG (`1.001193`, `1.004602`), máy chủ mock loopback chèn lỗi, chặn fail-closed `subscribe_changes` SSRF & cô lập tenant phía server, và xuất báo cáo JSON/Markdown/JUnit XML tại [`examples/mcp-conformance-harness/`](https://github.com/DOS/Luat/tree/main/examples/mcp-conformance-harness).
- **Gói Giám sát Grafana, Datadog & OpenTelemetry GenAI cho MCP Gateway (`examples/otel-grafana-datadog-dashboards/`):** Pipeline ẩn bí mật OTel Collector (`RE2`/OTTL), dashboard Grafana + cảnh báo SLO burn-rate Prometheus, dashboard Datadog + 10 monitor, và CLI phát OTLP/HTTP JSON tổng hợp & kiểm định 22 công cụ (`dos-law-obs`) không phụ thuộc ngoài tại [`examples/otel-grafana-datadog-dashboards/`](https://github.com/DOS/Luat/tree/main/examples/otel-grafana-datadog-dashboards).
- **Bộ Đánh giá Trích dẫn Pháp lý Langfuse & Arize Phoenix (`examples/eval-langfuse-phoenix/`):** Bộ chấm điểm xác định 5 trục bằng Node.js 20+ (`citation_grounding`, `superseded_decree`, `vbhn_primary_source`, `tthc_drift`, `disclaimer_presence`) xuất trace, điểm số và span OpenInference OTLP/HTTP JSON (`traceparent`) sang **Langfuse** và **Arize Phoenix** tại [`examples/eval-langfuse-phoenix/`](https://github.com/DOS/Luat/tree/main/examples/eval-langfuse-phoenix).

### B. 17 MCP Client cục bộ (IDE & CLI)
Các mẫu cấu hình chuẩn có sẵn trong [`mcp/configs/`](https://github.com/DOS/Luat/tree/main/mcp/configs) hoặc sinh tự động qua `dos-law-check init <client>` (`--list`, `--format`, `--dry-run`):
1. **Claude Desktop**
2. **Claude Code**
3. **Gemini CLI**
4. **OpenAI Codex CLI**
5. **VS Code**
6. **Cursor**
7. **Antigravity**
8. **OpenClaw / DOSClaw**
9. **Windsurf**
10. **Zed**
11. **Cline / Roo Code**
12. **JetBrains AI**
13. **Cherry Studio**
14. **OpenCode**
15. **Goose**
16. **Continue.dev**
17. **Amazon Q Developer**

### C. Claude Code Plugin & Bộ quy tắc AI Coding Rules
- **Claude Code Plugin (`dos-law`):** Cài đặt từ [`connectors/claude-code-plugin/`](https://github.com/DOS/Luat/tree/main/connectors/claude-code-plugin), cung cấp **11 lệnh slash fail-closed** trực tiếp: `/dos-law:luat-search`, `/dos-law:luat-verify`, `/dos-law:luat-audit`, `/dos-law:luat-check`, `/dos-law:luat-hs`, `/dos-law:luat-thutuc`, `/dos-law:luat-contract`, cùng 4 lệnh chuyên ngành doanh nghiệp Việt Nam `/dos-law:luat-bds`, `/dos-law:luat-fintech`, `/dos-law:luat-yte`, `/dos-law:luat-tmdt`.
- **AI Coding Rule Packs (22 Công cụ MCP + 4 Chuyên ngành VN):** Bộ quy tắc chống bịa đặt điều luật kèm rào chắn HS/FTA, TTHC, VBHN và 4 chuyên ngành doanh nghiệp Việt Nam cho Cursor (`.mdc`), Windsurf, GitHub Copilot và `CLAUDE.md` / `AGENTS.md` tại [`connectors/ai-rules/`](https://github.com/DOS/Luat/tree/main/connectors/ai-rules).
- **Bộ cấu hình MCP cho AI Agent Frameworks:** 4 manifest 22 công cụ Streamable HTTP cho **LangGraph**, **Microsoft AutoGen v0.4+**, **deepset Haystack 2.x** và **Vercel AI SDK v6+** tại [`connectors/agent-frameworks/`](https://github.com/DOS/Luat/tree/main/connectors/agent-frameworks).
- **Danh bạ MCP công khai:** Đã đăng ký chuẩn tại **Official MCP Registry (`ai.dos/law`)** ([hướng dẫn](../mcp-registry.md)), cùng manifest cho **Glama**, **Smithery** và **PulseMCP** ([`connectors/directories/`](https://github.com/DOS/Luat/tree/main/connectors/directories)).

---

## 2. 20 Agent Skills Pháp lý Việt Nam

Cài đặt trọn bộ **20 kỹ năng mở (`Apache-2.0`)** vào trợ lý AI chỉ bằng một lệnh:

```bash
npx skills add DOS/Luat
```

Mã nguồn đầy đủ nằm tại [`skills/`](https://github.com/DOS/Luat/tree/main/skills):

| # | Tên kỹ năng | Công cụ MCP chính | Nghiệp vụ trọng tâm |
|---|---|---|---|
| 1 | **`vn-law-research`** | `search_laws`, `get_article`, `get_law_as_of`, `compare_versions`, `get_related_laws` | Tra cứu pháp luật song thời (Trung ương & 64 tỉnh/thành), tái dựng hợp nhất tại `as_of_date`, so sánh diff & duyệt đồ thị quan hệ |
| 2 | **`vn-citation-verify`** | `verify_citation`, `check_effectiveness` | Kiểm chứng trích dẫn chống bịa đặt: bắt buộc đối chiếu Canonical URI, `version_id` bất biến và hiệu lực tại `as_of_date` |
| 3 | **`vn-compliance-check`** | `check_obligations`, `get_wiki_topic`, `get_recent_changes`, `subscribe_changes` | Rà soát nghĩa vụ tuân thủ theo bộ quy tắc `human_approved` (fail-closed), tra cứu Legal Wiki và đăng ký Legal Watch |
| 4 | **`vn-contract-review`** | `search_laws`, `get_article`, `check_effectiveness`, `compare_versions`, `verify_citation` | Rà soát điều khoản hợp đồng, kiểm tra hiệu lực hai mốc ngày (ngày ký vs hiện tại) và dừng an toàn khi `insufficient_evidence` |
| 5 | **`vn-tax-deadline-check`** | `search_laws`, `get_law_as_of`, `check_obligations`, `verify_citation`, `get_recent_changes` | Kiểm tra nghĩa vụ thuế GTGT, TNDN, TNCN, hóa đơn điện tử và hạn nộp theo quy tắc `human_approved` |
| 6 | **`vn-labor-hr-check`** | `search_laws`, `check_effectiveness`, `check_obligations`, `verify_citation` | Kiểm tra Bộ luật Lao động, BHXH/BHYT/BHTN và lương tối thiểu vùng theo `scope`/`province` |
| 7 | **`vn-invoice-vendor-risk-check`** | `check_business_risk`, `check_invoice_vendor_risk`, `verify_citation`, `check_effectiveness` | Kiểm tra rủi ro hóa đơn đầu vào & MST nhà cung cấp theo `invoice_date` (ngưỡng 5 triệu từ `2025-07-01`, `issued_before_notice`, hồ sơ giải trình) |
| 8 | **`vn-regulatory-impact`** | `assess_regulatory_impact`, `compare_versions`, `get_law_as_of`, `check_obligations`, `verify_citation` | Đánh giá tác động quy định trước-sau giữa `date_a` và `date_b`, tách biệt tuyệt đối văn bản sửa đổi thi hành với VBHN, bắt buộc `human_review_required: true` |
| 9 | **`vn-precedent-research`** | `search_precedents`, `get_precedent`, `get_article`, `check_effectiveness`, `verify_citation` | Tra cứu Án lệ TANDTC chính thức (`https://anle.toaan.gov.vn/`), bắt buộc nêu rõ `status` (`active`/`superseded`/`revoked`) và kiểm chứng lại `legal_bases` |
| 10 | **`vn-legal-templates`** | `search_templates`, `get_template`, `check_effectiveness`, `verify_citation` | Tra cứu và xác minh Biểu mẫu pháp lý chính thức (`https://*.gov.vn`/`vbpl.vn`/`quochoi.vn`), bắt buộc kiểm tra `effectiveness_status` theo `as_of_date` và kiểm chứng `legal_bases` |
| 11 | **`vn-hs-tariff`** | `search_hs_codes`, `get_hs_tariff`, `check_effectiveness`, `verify_citation` | Tra cứu Mã HS (2/4/6/8 chữ số) & 21 biểu thuế XNK – 16 FTA, nhắc mẫu C/O (`co_form`), tính thuế nhập khẩu qua `POST /hs-codes/calculate`, bắt buộc mốc ngày `as_of` & kiểm chứng Nghị định gốc |
| 12 | **`vn-admin-procedures`** | `search_procedures`, `get_procedure`, `check_effectiveness`, `verify_citation` | Tra cứu 7.145 Thủ tục hành chính (*TTHC*) đồng bộ từ `https://dichvucong.gov.vn/`, xác minh nguồn chính thức và cảnh báo độ trễ căn cứ pháp lý theo `as_of_date` |
| 13 | **`vn-customs-co-audit`** | `search_hs_codes`, `get_hs_tariff`, `search_procedures`, `get_procedure`, `verify_citation` | Kiểm toán tờ khai hải quan VNACCS/VCIS, 21 biểu thuế XNK – 16 FTA, điều kiện C/O & tính thuế chồng tầng Nhập khẩu/TTĐB/GTGT với cổng fail-closed `HOLD`/`WARN`/`ALLOW` |
| 14 | **`vn-hr-bhxh-41-2024`** | `search_laws`, `check_effectiveness`, `assess_regulatory_impact`, `check_obligations`, `verify_citation` | Kiểm toán hợp đồng lao động & nhóm đối tượng BHXH bắt buộc theo Bộ luật Lao động `45/2019/QH14` và Luật BHXH `41/2024/QH15` (`2025-07-01`), tách bạch VBHN & `#545` |
| 15 | **`vn-statutory-calendar`** | `check_obligations`, `search_laws`, `check_effectiveness`, `verify_citation` | Sinh lịch nghĩa vụ thuế/BCTC kiểm toán 90 ngày/BHXH Điều 34(4) Luật `41/2024/QH15` giai đoạn 2025–2027, chuyển ngày nghỉ Điều 86 TT `80/2021/TT-BTC`, mốc `2026-07-01` Luật `108/2025/QH15` & Nghị định `252/2026/NĐ-CP` (Điều 24(2) TNDN tạm nộp cuối tháng), TMĐT `122/2025/QH15` & `248/2026/NĐ-CP` (chuyển tiếp `2027-06-30`) & `.ics` RFC 5545 |
| 16 | **`vn-cloud-drive-legal-audit`** | `verify_citation`, `check_effectiveness`, `get_procedure`, `search_hs_codes` | Kiểm toán theo lô thư mục tài liệu `.docx`/`.md`/`.txt` trên Google Drive, SharePoint & Local với rào chắn mã TTHC `#545`, tách bạch VBHN, cô lập token đám mây & báo cáo SARIF 2.1.0 |
| 17 | **`vn-real-estate-land-31-2024`** | `search_laws`, `check_effectiveness`, `verify_citation`, `assess_regulatory_impact`, `get_procedure` | Tuân thủ BĐS, Luật Đất đai (`31/2024/QH15`), Nhà ở (`27/2023/QH15`) & Kinh doanh BĐS (`29/2023/QH15`) mốc `2024-08-01`, trần thanh toán nhà ở hình thành trong tương lai (`<=5%`/`<=30%`/`<=70%` trong nước/`<=50%` FDI/`<=95%`), Điều 48 không tiền mặt & ngưỡng `5 triệu VNĐ` |
| 18 | **`vn-fintech-aml-52-2024`** | `search_laws`, `check_effectiveness`, `verify_citation`, `assess_regulatory_impact`, `check_business_risk` | Tuân thủ FinTech, Thanh toán không dùng tiền mặt (`52/2024/NĐ-CP`), AML (`14/2022/QH15`, QĐ `11/2023/QĐ-TTg` `400 triệu VNĐ` LVR/STR), sinh trắc học NHNN (`>10M/GD`, `>20M/ngày`), ngưỡng GTGT `5 triệu VNĐ` & PDPA (`91/2025/QH15`) |
| 19 | **`vn-healthcare-cosmetics-dvcqg`** | `search_laws`, `verify_citation`, `get_procedure`, `get_hs_tariff`, `check_effectiveness` | Tuân thủ Y tế, Mỹ phẩm (`06/2011/TT-BYT`), TPBVSK (`15/2018/NĐ-CP` câu khuyến cáo bắt buộc & XNQC), Thiết bị Y tế (`98/2021/NĐ-CP`), Luật Quảng cáo `16/2012/QH13`, Luật Dược `44/2024/QH15` & tra cứu TTHC DVCQG / HS |
| 20 | **`vn-ecommerce-tax-117-2025`** | `search_laws`, `check_effectiveness`, `verify_citation`, `check_invoice_vendor_risk`, `check_obligations` | Tuân thủ Thuế Sàn TMĐT & Hộ Kinh doanh qua mốc `2026-07-01` (`< 2026-07-01` NĐ `117/2025/NĐ-CP` & `52/2013`/`85/2021`; `>= 2026-07-01` NĐ `252/2026/NĐ-CP` Chương III Điều 44(2)(b) mức cao nhất, Điều 24(2) TNDN, Điều 74(3), Luật `122/2025/QH15` & NĐ `248/2026/NĐ-CP` Điều 53 tới `2027-06-30`), cổng MST doanh nghiệp & ngưỡng `5 triệu VNĐ` Luật `48/2024/QH15`, Luật `108/2025/QH15` Điều 52 |

---

## Tài liệu liên quan

- [Kết nối AI 1-chạm (`DOS.Me` OAuth 2.1)](../luat-app/ket-noi-ai-mot-cham.md)
- [Tài liệu 22 công cụ MCP (`MCP 2025-03-26`)](../mcp-tools.md)
- [Tích hợp AI Framework (Vercel AI SDK v6+, LangGraph, AutoGen v0.4+, Haystack 2.x, LangChain, CrewAI, LlamaIndex, Google ADK, PydanticAI, Claude Agent SDK)](../integrations.md)
- [Official MCP Registry & Xác minh Namespace](../mcp-registry.md)
