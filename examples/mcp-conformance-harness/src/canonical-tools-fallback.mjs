/**
 * Built-in canonical 22-tool fallback manifest matching `mcp/tools.json` 1:1
 * (17 Free read-only + 5 Paid [4 read-only, 1 write]), preserving complete
 * `inputSchema` definitions for standalone execution outside the monorepo.
 *
 * Zero third-party dependencies — Node.js >= 20 built-ins only.
 *
 * @license Apache-2.0
 */

function deepFreeze(value) {
  if (value && typeof value === "object") {
    Object.freeze(value);
    for (const child of Object.values(value)) {
      deepFreeze(child);
    }
  }
  return value;
}

export const CANONICAL_22_TOOLS_FALLBACK = deepFreeze([
  {
    "name": "search_laws",
    "description": "Hybrid Vietnamese legal search (exact + FTS + vector + graph rerank) filtered by temporal validity.",
    "tier": "free",
    "readOnly": true,
    "required": [
      "query"
    ],
    "properties": [
      "query",
      "domains",
      "as_of_date",
      "min_tier",
      "doc_type",
      "status",
      "issuer",
      "year",
      "search_in",
      "scope",
      "province",
      "limit"
    ],
    "inputSchema": {
      "type": "object",
      "additionalProperties": false,
      "required": [
        "query"
      ],
      "properties": {
        "query": {
          "type": "string",
          "minLength": 1,
          "maxLength": 1000,
          "description": "Natural language legal query or document/article citation."
        },
        "domains": {
          "type": "array",
          "maxItems": 20,
          "items": {
            "type": "string",
            "minLength": 1
          },
          "description": "Optional legal domain slugs (e.g., ['tax', 'e-invoices', 'labor'])."
        },
        "as_of_date": {
          "type": "string",
          "format": "date",
          "description": "Point-in-time legal date (YYYY-MM-DD)."
        },
        "min_tier": {
          "type": "string",
          "enum": [
            "bronze",
            "silver",
            "gold"
          ],
          "description": "Minimum data quality medallion tier."
        },
        "doc_type": {
          "type": "string",
          "enum": [
            "hp",
            "bl",
            "luat",
            "nq",
            "pl",
            "l",
            "nd",
            "qd",
            "tt",
            "ttlt",
            "ct",
            "vbhn",
            "cv",
            "tb",
            "khac",
            "hien_phap",
            "bo_luat",
            "nghi_quyet",
            "phap_lenh",
            "lenh",
            "nghi_dinh",
            "quyet_dinh",
            "thong_tu",
            "thong_tu_lien_tich",
            "chi_thi",
            "van_ban_hop_nhat",
            "cong_van",
            "thong_bao"
          ],
          "description": "Optional document type filter (15 canonical LegalDocType codes or 13 snake_case Vietnamese aliases)."
        },
        "status": {
          "type": "string",
          "enum": [
            "effective",
            "amended",
            "expired",
            "not_yet_effective"
          ],
          "description": "Optional effectiveness status filter at as_of_date ('effective', 'amended', 'expired', or 'not_yet_effective')."
        },
        "issuer": {
          "type": "string",
          "minLength": 1,
          "maxLength": 120,
          "description": "Optional issuing authority filter (trimmed, 1..120 chars; e.g., 'Quốc hội', 'Chính phủ', 'Bộ Tài chính')."
        },
        "year": {
          "type": "integer",
          "minimum": 1945,
          "maximum": 2100,
          "description": "Optional promulgation year filter (integer 1945..2100)."
        },
        "search_in": {
          "type": "string",
          "enum": [
            "all",
            "number",
            "title",
            "content"
          ],
          "description": "Optional search target scope ('all', 'number', 'title', or 'content')."
        },
        "scope": {
          "type": "string",
          "enum": [
            "central",
            "provincial",
            "all"
          ],
          "description": "Optional territorial jurisdiction scope filter ('central', 'provincial', or 'all'). Cannot be combined with province when scope='central'."
        },
        "province": {
          "type": "string",
          "minLength": 1,
          "maxLength": 120,
          "description": "Optional Vietnamese province/municipality slug (64 canonical slugs) or province name/alias resolved server-side. Cannot be combined with scope='central'."
        },
        "limit": {
          "type": "integer",
          "minimum": 1,
          "maximum": 50,
          "default": 10
        }
      }
    }
  },
  {
    "name": "get_article",
    "description": "Fetch an exact legal clause/article by canonical ELI/AKN URI with hierarchy breadcrumbs and active amendments.",
    "tier": "free",
    "readOnly": true,
    "required": [
      "node_uri"
    ],
    "properties": [
      "node_uri",
      "as_of_date"
    ],
    "inputSchema": {
      "type": "object",
      "additionalProperties": false,
      "required": [
        "node_uri"
      ],
      "properties": {
        "node_uri": {
          "type": "string",
          "minLength": 8,
          "maxLength": 256,
          "description": "Canonical ELI/AKN URI (e.g., 'vn/nd/2020/123-nd-cp/art-10/cl-2')."
        },
        "as_of_date": {
          "type": "string",
          "format": "date"
        }
      }
    }
  },
  {
    "name": "get_law_as_of",
    "description": "Reconstruct a point-in-time consolidated view of a legal document, explicitly marked synthesized vs official_consolidated.",
    "tier": "free",
    "readOnly": true,
    "required": [
      "doc_uri",
      "as_of_date"
    ],
    "properties": [
      "doc_uri",
      "as_of_date",
      "locale"
    ],
    "inputSchema": {
      "type": "object",
      "additionalProperties": false,
      "required": [
        "doc_uri",
        "as_of_date"
      ],
      "properties": {
        "doc_uri": {
          "type": "string",
          "minLength": 8,
          "maxLength": 256
        },
        "as_of_date": {
          "type": "string",
          "format": "date"
        },
        "locale": {
          "type": "string",
          "enum": [
            "vi",
            "en"
          ],
          "description": "Optional localization preference for rendered metadata and disclaimers ('vi' or 'en')."
        }
      }
    }
  },
  {
    "name": "check_effectiveness",
    "description": "Deterministic point-in-time effectiveness and amendment/repeal validity check for a document or node URI.",
    "tier": "free",
    "readOnly": true,
    "required": [
      "doc_uri_or_node_uri",
      "as_of_date"
    ],
    "properties": [
      "doc_uri_or_node_uri",
      "as_of_date"
    ],
    "inputSchema": {
      "type": "object",
      "additionalProperties": false,
      "required": [
        "doc_uri_or_node_uri",
        "as_of_date"
      ],
      "properties": {
        "doc_uri_or_node_uri": {
          "type": "string",
          "minLength": 8,
          "maxLength": 256
        },
        "as_of_date": {
          "type": "string",
          "format": "date"
        }
      }
    }
  },
  {
    "name": "compare_versions",
    "description": "Structured clause-level diff between two legal dates for a canonical node URI.",
    "tier": "free",
    "readOnly": true,
    "required": [
      "node_uri",
      "date_a",
      "date_b"
    ],
    "properties": [
      "node_uri",
      "date_a",
      "date_b"
    ],
    "inputSchema": {
      "type": "object",
      "additionalProperties": false,
      "required": [
        "node_uri",
        "date_a",
        "date_b"
      ],
      "properties": {
        "node_uri": {
          "type": "string",
          "minLength": 8,
          "maxLength": 256
        },
        "date_a": {
          "type": "string",
          "format": "date"
        },
        "date_b": {
          "type": "string",
          "format": "date"
        }
      }
    }
  },
  {
    "name": "get_related_laws",
    "description": "Recursive PostgreSQL temporal knowledge graph traversal (amends, guides, repeals, exceptions).",
    "tier": "free",
    "readOnly": true,
    "required": [
      "doc_uri"
    ],
    "properties": [
      "doc_uri",
      "relation_types",
      "depth"
    ],
    "inputSchema": {
      "type": "object",
      "additionalProperties": false,
      "required": [
        "doc_uri"
      ],
      "properties": {
        "doc_uri": {
          "type": "string",
          "minLength": 8,
          "maxLength": 256
        },
        "relation_types": {
          "type": "array",
          "maxItems": 9,
          "items": {
            "type": "string",
            "enum": [
              "amends",
              "replaces",
              "repeals",
              "partially_repeals",
              "guides",
              "implements",
              "cites",
              "exception_to",
              "suspends"
            ]
          }
        },
        "depth": {
          "type": "integer",
          "minimum": 1,
          "maximum": 3,
          "default": 1
        }
      }
    }
  },
  {
    "name": "get_recent_changes",
    "description": "List newly published, amended, repealed, or soon-to-take-effect legal provisions.",
    "tier": "free",
    "readOnly": true,
    "required": [
      "since_date"
    ],
    "properties": [
      "since_date",
      "domains",
      "impact_level"
    ],
    "inputSchema": {
      "type": "object",
      "additionalProperties": false,
      "required": [
        "since_date"
      ],
      "properties": {
        "since_date": {
          "type": "string",
          "format": "date"
        },
        "domains": {
          "type": "array",
          "maxItems": 20,
          "items": {
            "type": "string",
            "minLength": 1
          }
        },
        "impact_level": {
          "type": "string",
          "enum": [
            "low",
            "medium",
            "high",
            "critical"
          ]
        }
      }
    }
  },
  {
    "name": "get_wiki_topic",
    "description": "Fetch a derived Legal Wiki synthesis with grounded immutable version_id citations.",
    "tier": "free",
    "readOnly": true,
    "required": [
      "slug_or_query"
    ],
    "properties": [
      "slug_or_query",
      "include_stale"
    ],
    "inputSchema": {
      "type": "object",
      "additionalProperties": false,
      "required": [
        "slug_or_query"
      ],
      "properties": {
        "slug_or_query": {
          "type": "string",
          "minLength": 1,
          "maxLength": 500
        },
        "include_stale": {
          "type": "boolean",
          "default": false
        }
      }
    }
  },
  {
    "name": "verify_citation",
    "description": "Anti-hallucination citation verifier checking existence, point-in-time effectiveness, and claim support.",
    "tier": "free",
    "readOnly": true,
    "required": [
      "claim_text",
      "cited_doc_number"
    ],
    "properties": [
      "claim_text",
      "cited_doc_number",
      "cited_article",
      "as_of_date"
    ],
    "inputSchema": {
      "type": "object",
      "additionalProperties": false,
      "required": [
        "claim_text",
        "cited_doc_number"
      ],
      "properties": {
        "claim_text": {
          "type": "string",
          "minLength": 1,
          "maxLength": 4000
        },
        "cited_doc_number": {
          "type": "string",
          "minLength": 1,
          "maxLength": 128
        },
        "cited_article": {
          "type": "string",
          "minLength": 1,
          "maxLength": 128
        },
        "as_of_date": {
          "type": "string",
          "format": "date"
        }
      }
    }
  },
  {
    "name": "check_obligations",
    "description": "Query human_approved deterministic Compliance Rules for filing deadlines, tax thresholds, and statutory obligations.",
    "tier": "paid",
    "readOnly": true,
    "required": [
      "entity_profile",
      "period_ym"
    ],
    "properties": [
      "entity_profile",
      "period_ym"
    ],
    "inputSchema": {
      "type": "object",
      "additionalProperties": false,
      "required": [
        "entity_profile",
        "period_ym"
      ],
      "properties": {
        "entity_profile": {
          "type": "object",
          "additionalProperties": false,
          "required": [
            "entity_type"
          ],
          "properties": {
            "entity_type": {
              "type": "string",
              "enum": [
                "sme",
                "hkd",
                "llc",
                "jsc",
                "fdi",
                "individual",
                "other"
              ]
            },
            "industry_code": {
              "type": "string",
              "minLength": 1
            },
            "annual_revenue_vnd": {
              "type": "number",
              "minimum": 0
            },
            "employee_count": {
              "type": "integer",
              "minimum": 0
            },
            "region_code": {
              "type": "string",
              "minLength": 1
            },
            "tax_method": {
              "type": "string",
              "enum": [
                "deduction",
                "direct",
                "presumptive"
              ]
            }
          }
        },
        "period_ym": {
          "type": "string",
          "pattern": "^[0-9]{4}-(0[1-9]|1[0-2])$"
        }
      }
    }
  },
  {
    "name": "subscribe_changes",
    "description": "Register Legal Watch in-app and optional HTTPS webhook notifications for the server-verified authenticated tenant (tenant_org_id is strictly server-bound; webhook_url enforces HTTPS-only + SSRF blocking).",
    "tier": "paid",
    "readOnly": false,
    "required": [],
    "properties": [
      "domains",
      "doc_uris",
      "entity_profile_id",
      "webhook_url",
      "subscription_scope",
      "delivery_mode"
    ],
    "inputSchema": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "domains": {
          "type": "array",
          "maxItems": 20,
          "default": [],
          "items": {
            "type": "string",
            "minLength": 1
          }
        },
        "doc_uris": {
          "type": "array",
          "maxItems": 100,
          "items": {
            "type": "string",
            "minLength": 8,
            "maxLength": 256
          }
        },
        "entity_profile_id": {
          "type": "string",
          "format": "uuid"
        },
        "webhook_url": {
          "type": [
            "string",
            "null"
          ],
          "format": "uri",
          "pattern": "^https://"
        },
        "subscription_scope": {
          "type": "string",
          "enum": [
            "legal",
            "business_risk_mst",
            "both"
          ]
        },
        "delivery_mode": {
          "type": "string",
          "enum": [
            "in_app_only",
            "webhook"
          ]
        }
      },
      "anyOf": [
        {
          "required": [
            "domains"
          ],
          "properties": {
            "domains": {
              "minItems": 1
            }
          }
        },
        {
          "required": [
            "doc_uris"
          ],
          "properties": {
            "doc_uris": {
              "minItems": 1
            }
          }
        },
        {
          "required": [
            "subscription_scope"
          ],
          "properties": {
            "subscription_scope": {
              "const": "business_risk_mst"
            }
          }
        }
      ],
      "allOf": [
        {
          "if": {
            "required": [
              "delivery_mode"
            ],
            "properties": {
              "delivery_mode": {
                "const": "webhook"
              }
            }
          },
          "then": {
            "required": [
              "webhook_url"
            ],
            "properties": {
              "webhook_url": {
                "type": "string"
              }
            }
          }
        },
        {
          "if": {
            "required": [
              "delivery_mode"
            ],
            "properties": {
              "delivery_mode": {
                "const": "in_app_only"
              }
            }
          },
          "then": {
            "properties": {
              "webhook_url": {
                "type": "null"
              }
            }
          }
        }
      ]
    }
  },
  {
    "name": "assess_regulatory_impact",
    "description": "Deterministic before-vs-after regulatory impact assessment correlating clause-level legal diffs between date_a and date_b with human_approved compliance obligation deltas (always human_review_required: true).",
    "tier": "paid",
    "readOnly": true,
    "required": [
      "date_a",
      "date_b"
    ],
    "properties": [
      "node_uri",
      "doc_uri",
      "date_a",
      "date_b",
      "entity_profile",
      "entity_profile_id",
      "project_id",
      "domains"
    ],
    "inputSchema": {
      "type": "object",
      "additionalProperties": false,
      "required": [
        "date_a",
        "date_b"
      ],
      "allOf": [
        {
          "anyOf": [
            {
              "required": [
                "node_uri"
              ]
            },
            {
              "required": [
                "doc_uri"
              ]
            }
          ]
        },
        {
          "anyOf": [
            {
              "required": [
                "entity_profile"
              ]
            },
            {
              "required": [
                "entity_profile_id"
              ]
            },
            {
              "required": [
                "project_id"
              ]
            }
          ]
        }
      ],
      "properties": {
        "node_uri": {
          "type": "string",
          "minLength": 8,
          "maxLength": 256,
          "description": "Canonical node URI to compare (e.g., vn/nd/2020/123-nd-cp/art-10/cl-2). Provide node_uri or doc_uri."
        },
        "doc_uri": {
          "type": "string",
          "minLength": 8,
          "maxLength": 256,
          "description": "Canonical document URI to compare (e.g., vn/nd/2020/123-nd-cp). Provide node_uri or doc_uri."
        },
        "date_a": {
          "type": "string",
          "format": "date",
          "pattern": "^\\d{4}-\\d{2}-\\d{2}$",
          "description": "Baseline ISO date (YYYY-MM-DD, must be <= date_b)."
        },
        "date_b": {
          "type": "string",
          "format": "date",
          "pattern": "^\\d{4}-\\d{2}-\\d{2}$",
          "description": "Comparison ISO date (YYYY-MM-DD, must be >= date_a)."
        },
        "entity_profile": {
          "type": "object",
          "additionalProperties": false,
          "required": [
            "entity_type"
          ],
          "properties": {
            "entity_type": {
              "type": "string",
              "enum": [
                "sme",
                "hkd",
                "llc",
                "jsc",
                "fdi",
                "individual",
                "other"
              ]
            },
            "industry_code": {
              "type": "string",
              "minLength": 1
            },
            "annual_revenue_vnd": {
              "type": "number",
              "minimum": 0
            },
            "employee_count": {
              "type": "integer",
              "minimum": 0
            },
            "region_code": {
              "type": "string",
              "minLength": 1
            },
            "tax_method": {
              "type": "string",
              "enum": [
                "deduction",
                "direct",
                "presumptive"
              ]
            }
          }
        },
        "entity_profile_id": {
          "type": "string",
          "format": "uuid",
          "description": "Saved tenant entity profile UUID."
        },
        "project_id": {
          "type": "string",
          "format": "uuid",
          "description": "Saved compliance project UUID whose entity profile will be resolved server-side."
        },
        "domains": {
          "type": "array",
          "maxItems": 20,
          "items": {
            "type": "string",
            "minLength": 1
          },
          "description": "Optional legal domain filter slugs (max 20)."
        }
      }
    }
  },
  {
    "name": "search_precedents",
    "description": "Search and filter official Vietnamese Supreme People's Court Precedents (Án lệ TANDTC) by keyword, legal domain, status (active/superseded/revoked), promulgation year, or linked statutory Canonical Document URI.",
    "tier": "free",
    "readOnly": true,
    "required": [],
    "properties": [
      "q",
      "domain",
      "status",
      "year",
      "doc_uri",
      "page",
      "limit"
    ],
    "inputSchema": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "q": {
          "type": "string",
          "minLength": 1,
          "maxLength": 300,
          "description": "Optional search keyword or phrase."
        },
        "domain": {
          "type": "string",
          "enum": [
            "dan-su",
            "hinh-su",
            "hanh-chinh",
            "kinh-doanh-thuong-mai",
            "lao-dong",
            "hon-nhan-gia-dinh",
            "dat-dai",
            "thue-tai-chinh",
            "khac"
          ],
          "description": "Optional Case Law domain slug."
        },
        "status": {
          "type": "string",
          "enum": [
            "active",
            "superseded",
            "revoked"
          ],
          "description": "Optional precedent lifecycle status."
        },
        "year": {
          "type": "integer",
          "minimum": 2000,
          "maximum": 2100,
          "description": "Optional 4-digit promulgation year."
        },
        "doc_uri": {
          "type": "string",
          "minLength": 8,
          "maxLength": 256,
          "description": "Optional statutory Canonical Document URI linked to the precedent (e.g., vn/bl/2015/91-2015-qh13)."
        },
        "page": {
          "type": "integer",
          "minimum": 1,
          "maximum": 200,
          "default": 1,
          "description": "1-based page number."
        },
        "limit": {
          "type": "integer",
          "minimum": 1,
          "maximum": 50,
          "default": 20,
          "description": "Items per page (1..50)."
        }
      }
    }
  },
  {
    "name": "get_precedent",
    "description": "Retrieve the complete text, official anle.toaan.gov.vn source URL, lifecycle status, and linked statutory legal_bases for a Vietnamese Supreme People's Court Precedent (Án lệ TANDTC) by slug.",
    "tier": "free",
    "readOnly": true,
    "required": [
      "slug"
    ],
    "properties": [
      "slug"
    ],
    "inputSchema": {
      "type": "object",
      "additionalProperties": false,
      "required": [
        "slug"
      ],
      "properties": {
        "slug": {
          "type": "string",
          "minLength": 1,
          "maxLength": 160,
          "pattern": "^[a-z0-9]+(?:-[a-z0-9]+)*$",
          "description": "Lowercase kebab-case ASCII precedent slug (e.g., an-le-so-01-2016-al)."
        }
      }
    }
  },
  {
    "name": "search_templates",
    "description": "Search and filter Vietnamese Legal Templates, Forms & Curated Contracts (Biểu mẫu pháp lý & Hợp đồng mẫu) from National Public Service Portal procedures, statutory document appendices, and curated contracts by keyword, domain, source_type, status, and point-in-time as_of_date.",
    "tier": "free",
    "readOnly": true,
    "required": [],
    "properties": [
      "q",
      "domain",
      "source_type",
      "status",
      "as_of_date",
      "page",
      "limit"
    ],
    "inputSchema": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "q": {
          "type": "string",
          "minLength": 1,
          "maxLength": 200,
          "description": "Optional search keyword or form code."
        },
        "domain": {
          "type": "string",
          "minLength": 1,
          "maxLength": 160,
          "description": "Optional legal domain filter."
        },
        "source_type": {
          "type": "string",
          "enum": [
            "all",
            "curated_contract",
            "procedure",
            "appendix"
          ],
          "default": "all",
          "description": "Optional template source origin filter."
        },
        "status": {
          "type": "string",
          "enum": [
            "all",
            "valid",
            "amended",
            "expired"
          ],
          "default": "all",
          "description": "Optional point-in-time effectiveness status filter."
        },
        "as_of_date": {
          "type": "string",
          "format": "date",
          "description": "Optional ISO date (YYYY-MM-DD) for point-in-time effectiveness evaluation."
        },
        "page": {
          "type": "integer",
          "minimum": 1,
          "maximum": 1000,
          "default": 1,
          "description": "1-based page number."
        },
        "limit": {
          "type": "integer",
          "minimum": 1,
          "maximum": 100,
          "default": 20,
          "description": "Items per page (1..100)."
        }
      }
    }
  },
  {
    "name": "get_template",
    "description": "Fetch full metadata, placeholders, clauses, download URL or .docx path, statutory legal bases (doc_uri), and clean preview text for an official form, statutory appendix, or curated contract template by ID (proc:<id>, app:<version_id>, or curated:<slug>).",
    "tier": "free",
    "readOnly": true,
    "required": [
      "id"
    ],
    "properties": [
      "id",
      "as_of_date"
    ],
    "inputSchema": {
      "type": "object",
      "additionalProperties": false,
      "required": [
        "id"
      ],
      "properties": {
        "id": {
          "type": "string",
          "minLength": 5,
          "maxLength": 200,
          "pattern": "^(?:(?:proc|app):[A-Za-z0-9][A-Za-z0-9._-]{0,190}|curated:[a-z0-9]+(?:-[a-z0-9]+)*)$",
          "description": "Canonical template ID (prefix proc:, app:, or curated:, e.g., proc:1.000123-mau-01 or curated:hdld-xac-dinh-thoi-han)."
        },
        "as_of_date": {
          "type": "string",
          "format": "date",
          "description": "Optional ISO date (YYYY-MM-DD) for point-in-time effectiveness evaluation."
        }
      }
    }
  },
  {
    "name": "check_business_risk",
    "description": "Look up official Vietnamese taxpayer registration status (MST/HKD) and CAPTCHA-free public risk bulletins (Tax, BHXH, Procurement) with full evidence provenance and 1-click official deep links.",
    "tier": "paid",
    "readOnly": true,
    "required": [
      "tax_code"
    ],
    "properties": [
      "tax_code",
      "include_industries",
      "include_fuzzy_matches",
      "force_refresh"
    ],
    "inputSchema": {
      "type": "object",
      "additionalProperties": false,
      "required": [
        "tax_code"
      ],
      "properties": {
        "tax_code": {
          "type": "string",
          "pattern": "^(\\d{10}|\\d{10}-\\d{3}|\\d{12})$",
          "description": "Vietnamese tax code: 10-digit enterprise MST, 10-3 branch MST, or 12-digit CCCD household business (HKD)."
        },
        "include_industries": {
          "type": "boolean",
          "default": false
        },
        "include_fuzzy_matches": {
          "type": "boolean",
          "default": false
        },
        "force_refresh": {
          "type": "boolean",
          "default": false
        }
      }
    }
  },
  {
    "name": "check_invoice_vendor_risk",
    "description": "Evaluate point-in-time Vietnamese e-invoice vendor legal risk against historical tax notice windows and Gate 4 human-approved statutory thresholds (Decree 125/2020, Law 48/2024, Law 108/2025).",
    "tier": "paid",
    "readOnly": true,
    "required": [
      "tax_code",
      "invoice_date"
    ],
    "properties": [
      "tax_code",
      "invoice_date",
      "invoice_amount_vnd",
      "same_day_total_vnd",
      "invoice_type"
    ],
    "inputSchema": {
      "type": "object",
      "additionalProperties": false,
      "required": [
        "tax_code",
        "invoice_date"
      ],
      "properties": {
        "tax_code": {
          "type": "string",
          "pattern": "^(\\d{10}|\\d{10}-\\d{3}|\\d{12})$",
          "description": "Seller Vietnamese tax code (10-digit enterprise MST, 10-3 branch, or 12-digit CCCD HKD)."
        },
        "invoice_date": {
          "type": "string",
          "format": "date",
          "description": "Point-in-time invoice issuance date (YYYY-MM-DD)."
        },
        "invoice_amount_vnd": {
          "type": "number",
          "minimum": 0
        },
        "same_day_total_vnd": {
          "type": "number",
          "minimum": 0
        },
        "invoice_type": {
          "type": "string",
          "enum": [
            "vat_einvoice",
            "sales_einvoice",
            "pos_cash_register"
          ]
        }
      }
    }
  },
  {
    "name": "search_hs_codes",
    "description": "Search Vietnam HS nomenclature codes (2/4/6/8-digit) by product description or HS code prefix with point-in-time MFN and best preferential FTA tariff highlights across 21 tariff regimes.",
    "tier": "free",
    "readOnly": true,
    "required": [
      "query"
    ],
    "properties": [
      "query",
      "chapter",
      "level",
      "regime",
      "as_of",
      "limit"
    ],
    "inputSchema": {
      "type": "object",
      "additionalProperties": false,
      "required": [
        "query"
      ],
      "properties": {
        "query": {
          "type": "string",
          "minLength": 1,
          "maxLength": 200,
          "description": "Product description in Vietnamese or English, or HS code digits/prefix (1..200 chars)."
        },
        "chapter": {
          "type": "string",
          "pattern": "^[0-9]{2}$",
          "description": "Optional 2-digit HS chapter filter (00..99, e.g., '09', '84')."
        },
        "level": {
          "type": "integer",
          "enum": [
            2,
            4,
            6,
            8
          ],
          "description": "Optional HS nomenclature depth (2, 4, 6, or 8 digits)."
        },
        "regime": {
          "type": "string",
          "enum": [
            "MFN",
            "NORMAL",
            "EXPORT",
            "VAT",
            "SCT",
            "ATIGA",
            "ACFTA",
            "AJCEP",
            "VJEPA",
            "AKFTA",
            "AANZFTA",
            "AIFTA",
            "VKFTA",
            "VCFTA",
            "VN_EAEU",
            "CPTPP",
            "EVFTA",
            "UKVFTA",
            "RCEP",
            "AHKFTA",
            "VIFTA"
          ],
          "description": "Optional tariff regime filter (21 canonical regimes)."
        },
        "as_of": {
          "type": "string",
          "format": "date",
          "description": "Optional point-in-time ISO date (YYYY-MM-DD) for evaluating tariff rate validity."
        },
        "limit": {
          "type": "integer",
          "minimum": 1,
          "maximum": 50,
          "default": 10,
          "description": "Maximum number of HS codes to return (1..50, default 10)."
        }
      }
    }
  },
  {
    "name": "get_hs_tariff",
    "description": "Retrieve full Vietnam HS code detail including parent hierarchy breadcrumb, child subheadings, and point-in-time MFN, NORMAL, EXPORT, VAT, SCT, and preferential FTA tariff rates with C/O forms and Decree provenance.",
    "tier": "free",
    "readOnly": true,
    "required": [
      "hs_code"
    ],
    "properties": [
      "hs_code",
      "regime",
      "as_of"
    ],
    "inputSchema": {
      "type": "object",
      "additionalProperties": false,
      "required": [
        "hs_code"
      ],
      "properties": {
        "hs_code": {
          "type": "string",
          "pattern": "^(?:[0-9]{2}|[0-9]{4}|[0-9]{6}|[0-9]{8})$",
          "description": "2, 4, 6, or 8-digit Vietnam HS code (e.g., '09012110')."
        },
        "regime": {
          "type": "string",
          "enum": [
            "MFN",
            "NORMAL",
            "EXPORT",
            "VAT",
            "SCT",
            "ATIGA",
            "ACFTA",
            "AJCEP",
            "VJEPA",
            "AKFTA",
            "AANZFTA",
            "AIFTA",
            "VKFTA",
            "VCFTA",
            "VN_EAEU",
            "CPTPP",
            "EVFTA",
            "UKVFTA",
            "RCEP",
            "AHKFTA",
            "VIFTA"
          ],
          "description": "Optional tariff regime filter (21 canonical regimes)."
        },
        "as_of": {
          "type": "string",
          "format": "date",
          "description": "Optional point-in-time ISO date (YYYY-MM-DD) for evaluating tariff rate validity."
        }
      }
    }
  },
  {
    "name": "search_procedures",
    "description": "Search Vietnamese Administrative Procedures (Thủ tục hành chính / TTHC) from the National Public Service Portal (DVCQG, https://dichvucong.gov.vn/) by keyword, implementation level, promulgating agency code, category, or full-process online availability.",
    "tier": "free",
    "readOnly": true,
    "required": [],
    "properties": [
      "q",
      "level",
      "agency_code",
      "category",
      "full_process",
      "page",
      "page_size"
    ],
    "inputSchema": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "q": {
          "type": "string",
          "minLength": 1,
          "maxLength": 200,
          "description": "Optional search keyword or DVCQG procedure code (1..200 chars)."
        },
        "level": {
          "type": "string",
          "enum": [
            "ministry",
            "province",
            "ward"
          ],
          "description": "Optional implementation level filter ('ministry', 'province', or 'ward')."
        },
        "agency_code": {
          "type": "string",
          "minLength": 1,
          "maxLength": 64,
          "description": "Optional promulgating agency code (e.g., 'G12' for Ministry of Finance)."
        },
        "category": {
          "type": "string",
          "minLength": 1,
          "maxLength": 200,
          "description": "Optional procedure domain/category filter."
        },
        "full_process": {
          "type": "boolean",
          "description": "Optional filter for full-process online public services (dịch vụ công trực tuyến toàn trình)."
        },
        "page": {
          "type": "integer",
          "minimum": 1,
          "maximum": 1000,
          "default": 1,
          "description": "1-based page number (1..1000, default 1)."
        },
        "page_size": {
          "type": "integer",
          "minimum": 1,
          "maximum": 50,
          "default": 20,
          "description": "Maximum items per page (1..50, default 20)."
        }
      }
    }
  },
  {
    "name": "get_procedure",
    "description": "Retrieve full Vietnamese Administrative Procedure (TTHC) detail by canonical DVCQG code or slug, including execution methods, fees, steps, profile components, attachments, and deterministic point-in-time legal-basis drift alerts.",
    "tier": "free",
    "readOnly": true,
    "required": [
      "code_or_slug"
    ],
    "properties": [
      "code_or_slug",
      "as_of_date"
    ],
    "inputSchema": {
      "type": "object",
      "additionalProperties": false,
      "required": [
        "code_or_slug"
      ],
      "properties": {
        "code_or_slug": {
          "type": "string",
          "minLength": 1,
          "maxLength": 200,
          "pattern": "^(?!.*\\.\\.)(?=.*[A-Za-z0-9])[A-Za-z0-9._-]{1,200}$",
          "description": "Canonical DVCQG procedure code (e.g., '2.002043.H26') or slug."
        },
        "as_of_date": {
          "type": "string",
          "format": "date",
          "description": "Optional ISO date (YYYY-MM-DD) for point-in-time legal-basis effectiveness and drift evaluation."
        }
      }
    }
  },
  {
    "name": "screen_decree_141",
    "description": "Deterministic Vietnamese tax compliance screener for Decree 141/2026/NĐ-CP (vn/nd/2026/141-nd-cp): screens HKD/individual business 1B VND e-invoice mandate (mode: hkd_einvoice) and SME CIT exemption eligibility (mode: sme_cit_exemption) with exact statutory citations and mandatory requires_accountant_verification: true.",
    "tier": "free",
    "readOnly": true,
    "required": [
      "mode",
      "annual_revenue_vnd"
    ],
    "properties": [
      "mode",
      "locale",
      "entity_type",
      "enterprise_type",
      "tax_period_year",
      "annual_revenue_vnd",
      "currently_using_einvoice",
      "uses_pos_cash_register",
      "first_crossed_in_tax_period",
      "operating_months_in_reference_period",
      "has_accounting_books_and_invoices",
      "is_subsidiary_or_related_to_ineligible_enterprise",
      "has_excluded_income",
      "established_in_tax_period",
      "first_period_revenue_is_actual"
    ],
    "inputSchema": {
      "type": "object",
      "additionalProperties": false,
      "required": [
        "mode",
        "annual_revenue_vnd"
      ],
      "properties": {
        "mode": {
          "type": "string",
          "enum": [
            "hkd_einvoice",
            "sme_cit_exemption"
          ],
          "description": "Screening mode: 'hkd_einvoice' for HKD/individual business 1B VND e-invoice mandate, or 'sme_cit_exemption' for SME CIT exemption eligibility."
        },
        "locale": {
          "type": "string",
          "enum": [
            "vi",
            "en"
          ],
          "default": "vi"
        },
        "entity_type": {
          "type": "string",
          "enum": [
            "hkd",
            "individual"
          ],
          "description": "Required when mode='hkd_einvoice'."
        },
        "enterprise_type": {
          "type": "string",
          "enum": [
            "micro_sme",
            "newly_established_sme",
            "converted_from_hkd"
          ],
          "description": "Required when mode='sme_cit_exemption'."
        },
        "tax_period_year": {
          "type": "integer",
          "minimum": 2025,
          "maximum": 2035,
          "default": 2026
        },
        "annual_revenue_vnd": {
          "type": "integer",
          "minimum": 0,
          "maximum": 1000000000000
        },
        "currently_using_einvoice": {
          "type": "boolean",
          "default": false,
          "description": "Applicable when mode='hkd_einvoice'."
        },
        "uses_pos_cash_register": {
          "type": "boolean",
          "default": false,
          "description": "Applicable when mode='hkd_einvoice'."
        },
        "first_crossed_in_tax_period": {
          "type": "boolean",
          "description": "Applicable when mode='hkd_einvoice': true when crossing 1B VND cumulative revenue during this tax period."
        },
        "operating_months_in_reference_period": {
          "type": "integer",
          "minimum": 1,
          "maximum": 12,
          "default": 12,
          "description": "Applicable when mode='sme_cit_exemption'."
        },
        "has_accounting_books_and_invoices": {
          "type": "boolean",
          "default": true,
          "description": "Applicable when mode='sme_cit_exemption'."
        },
        "is_subsidiary_or_related_to_ineligible_enterprise": {
          "type": "boolean",
          "default": false,
          "description": "Applicable when mode='sme_cit_exemption'."
        },
        "has_excluded_income": {
          "type": "boolean",
          "default": false,
          "description": "Applicable when mode='sme_cit_exemption'."
        },
        "established_in_tax_period": {
          "type": "boolean",
          "description": "Applicable when mode='sme_cit_exemption' and enterprise_type='converted_from_hkd'."
        },
        "first_period_revenue_is_actual": {
          "type": "boolean",
          "description": "Applicable when mode='sme_cit_exemption' for first period screening."
        }
      }
    }
  },
  {
    "name": "screen_decree_441",
    "description": "Deterministic Vietnamese tax compliance screener for Decree 441/2026/NĐ-CP (vn/nd/2026/441-nd-cp): screens high-tech/strategic-tech CIT incentives (mode: cit_incentive) and CIT cash-payment deductibility exceptions at 5M VND (mode: cash_exception) with exact statutory citations and mandatory requires_accountant_verification: true.",
    "tier": "free",
    "readOnly": true,
    "required": [
      "mode"
    ],
    "properties": [
      "mode",
      "entity_category",
      "has_valid_certificate",
      "certificate_granted_date",
      "first_revenue_date",
      "first_taxable_income_date",
      "assessment_date",
      "prior_incentive_applied",
      "separate_accounting_maintained",
      "expense_category",
      "tax_period_year",
      "same_day_same_seller_amount_vnd",
      "seller_resides_in_difficult_area",
      "meets_bang_ke_threshold",
      "employee_resides_in_difficult_area",
      "employee_works_in_difficult_area",
      "has_supporting_vouchers"
    ],
    "inputSchema": {
      "type": "object",
      "additionalProperties": false,
      "required": [
        "mode"
      ],
      "properties": {
        "mode": {
          "type": "string",
          "enum": [
            "cit_incentive",
            "cash_exception"
          ],
          "description": "Screening mode: 'cit_incentive' for high-tech/strategic-tech CIT incentives, or 'cash_exception' for CIT cash-payment deductibility exceptions at 5M VND."
        },
        "entity_category": {
          "type": "string",
          "enum": [
            "strategic_tech",
            "high_tech_group_1",
            "rd_center",
            "high_tech_manufacturing",
            "ordinary_software_ai"
          ],
          "description": "Required when mode='cit_incentive'."
        },
        "has_valid_certificate": {
          "type": "boolean",
          "description": "Required when mode='cit_incentive'."
        },
        "certificate_granted_date": {
          "type": "string",
          "format": "date"
        },
        "first_revenue_date": {
          "type": "string",
          "format": "date"
        },
        "first_taxable_income_date": {
          "type": "string",
          "format": "date"
        },
        "assessment_date": {
          "type": "string",
          "format": "date"
        },
        "prior_incentive_applied": {
          "type": "boolean",
          "default": false
        },
        "separate_accounting_maintained": {
          "type": "boolean",
          "default": false
        },
        "expense_category": {
          "type": "string",
          "enum": [
            "agri_direct_producer",
            "individual_hkd_bang_ke",
            "remote_payroll_bonus",
            "general_business_expense"
          ],
          "description": "Required when mode='cash_exception'."
        },
        "tax_period_year": {
          "type": "integer",
          "minimum": 2025,
          "maximum": 2035,
          "default": 2026,
          "description": "Applicable when mode='cash_exception'."
        },
        "same_day_same_seller_amount_vnd": {
          "type": "number",
          "minimum": 0,
          "maximum": 1000000000000,
          "description": "Required when mode='cash_exception'."
        },
        "seller_resides_in_difficult_area": {
          "type": "boolean",
          "default": false
        },
        "meets_bang_ke_threshold": {
          "type": "boolean",
          "default": false
        },
        "employee_resides_in_difficult_area": {
          "type": "boolean",
          "default": false
        },
        "employee_works_in_difficult_area": {
          "type": "boolean",
          "default": false
        },
        "has_supporting_vouchers": {
          "type": "boolean",
          "default": false
        }
      }
    }
  },
  {
    "name": "check_vat_2027",
    "description": "Deterministic Vietnam VAT 2027 cutover (8% -> 10% on 2027-01-01) & Law 48/2024/QH15 rate checker (vn/luat/2024/48-qh15, vn/nq/2025/204-qh15, vn/nd/2025/174-nd-cp): evaluates eligible/excluded sectors, 2026 fuel special regime, Dec 2026 / Jan 2027 cross-year supply vs. invoice timing under bitemporal e-invoice rules (Decree 123/2020 & 70/2025 through 2026-06-30; Law 108/2025 & Decree 254/2026 from 2026-07-01), and credit vs. direct-revenue method with exact statutory citations and mandatory requires_accountant_verification: true.",
    "tier": "free",
    "readOnly": true,
    "required": [
      "category",
      "supply_date",
      "invoice_date"
    ],
    "properties": [
      "category",
      "transaction_type",
      "supply_date",
      "invoice_date",
      "tax_method",
      "net_amount_vnd",
      "locale"
    ],
    "inputSchema": {
      "type": "object",
      "additionalProperties": false,
      "required": [
        "category",
        "supply_date",
        "invoice_date"
      ],
      "properties": {
        "category": {
          "type": "string",
          "enum": [
            "standard_general",
            "coal_eligible_8",
            "gasoline_fuel",
            "excluded_telecom_finance_real_estate",
            "excluded_metals_mining",
            "excluded_sct_goods",
            "rate_5_percent",
            "rate_0_percent",
            "vat_exempt",
            "uncertain_mixed_bundle"
          ]
        },
        "transaction_type": {
          "type": "string",
          "enum": [
            "goods_sale",
            "service_completion",
            "construction_handover",
            "periodic_reconciliation",
            "advance_payment"
          ],
          "default": "goods_sale"
        },
        "supply_date": {
          "type": "string",
          "format": "date"
        },
        "invoice_date": {
          "type": "string",
          "format": "date"
        },
        "tax_method": {
          "type": "string",
          "enum": [
            "credit",
            "direct_revenue"
          ],
          "default": "credit"
        },
        "net_amount_vnd": {
          "type": "number",
          "minimum": 0,
          "maximum": 1000000000000
        },
        "locale": {
          "type": "string",
          "enum": [
            "vi",
            "en"
          ],
          "default": "vi"
        }
      }
    }
  },
  {
    "name": "check_pit_bhxh_2026",
    "description": "Deterministic Vietnam PIT (Law 109/2025/QH15: 5-bracket progressive schedule + 15.5M/6.2M deductions from 2026-01-01 vs. legacy 2025 7-bracket 11M/4.4M; vn/luat/2025/109-qh15; Decree 253/2026/NĐ-CP Art. 50(2) vn/nd/2026/253-nd-cp raising short-term 10% withholding threshold from 2M to 5M VND/payment from 2026-07-01 with has_valid_pit_commitment & individual_withholding_request) and compulsory BHXH/BHYT/BHTN checker (Social Insurance Law 41/2024/QH15 vn/luat/2024/41-qh15, Employment Law 74/2025/QH15 vn/luat/2025/74-qh15, Decrees 161/2026, 293/2025 & 399/2026): computes exact monthly employee/employer insurance caps, PIT brackets, net take-home, total employer cost, statutory citations, and mandatory requires_accountant_verification: true.",
    "tier": "free",
    "readOnly": true,
    "required": [
      "as_of_date",
      "gross_salary_vnd"
    ],
    "properties": [
      "as_of_date",
      "worker_type",
      "tax_residency",
      "region",
      "gross_salary_vnd",
      "insurance_salary_vnd",
      "dependents_count",
      "payments_per_month",
      "has_valid_pit_commitment",
      "individual_withholding_request",
      "locale"
    ],
    "inputSchema": {
      "type": "object",
      "additionalProperties": false,
      "required": [
        "as_of_date",
        "gross_salary_vnd"
      ],
      "properties": {
        "as_of_date": {
          "type": "string",
          "format": "date"
        },
        "worker_type": {
          "type": "string",
          "enum": [
            "vn_employee_contract_3m_plus",
            "vn_employee_contract_1m_to_3m",
            "vn_part_time_3m_plus",
            "vn_part_time_1m_to_3m",
            "foreign_employee_contract_12m_plus",
            "short_term_service_under_1m"
          ],
          "default": "vn_employee_contract_3m_plus"
        },
        "tax_residency": {
          "type": "string",
          "enum": [
            "resident",
            "non_resident"
          ],
          "default": "resident"
        },
        "region": {
          "type": "string",
          "enum": [
            "I",
            "II",
            "III",
            "IV"
          ],
          "default": "I"
        },
        "gross_salary_vnd": {
          "type": "number",
          "minimum": 0,
          "maximum": 10000000000
        },
        "insurance_salary_vnd": {
          "type": "number",
          "minimum": 0,
          "maximum": 10000000000
        },
        "dependents_count": {
          "type": "integer",
          "minimum": 0,
          "maximum": 20,
          "default": 0
        },
        "payments_per_month": {
          "type": "integer",
          "minimum": 1,
          "maximum": 31,
          "default": 1
        },
        "has_valid_pit_commitment": {
          "type": "boolean",
          "default": false,
          "description": "Optional Decree 253/2026/NĐ-CP Art. 50(2) / Circular 111/2013 Form 08/CK-TNCN commitment flag for short-term resident service income."
        },
        "individual_withholding_request": {
          "type": "boolean",
          "default": false,
          "description": "Optional Decree 253/2026/NĐ-CP Art. 50(2) individual request to withhold 10% PIT even when single payment is below the 5,000,000 VND threshold (from 2026-07-01)."
        },
        "locale": {
          "type": "string",
          "enum": [
            "vi",
            "en"
          ],
          "default": "vi"
        }
      }
    }
  }
]);
