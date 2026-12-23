using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace Dos.Law;

internal static class DosLawJson
{
    internal static readonly JsonSerializerOptions Options = new()
    {
        PropertyNameCaseInsensitive = true,
        DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull,
        Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping,
    };
}

/// <summary>
/// Active or historical temporal relationship attached to an <see cref="EvidenceItem"/>.
/// </summary>
public sealed class RelatedModification
{
    /// <summary>Bidirectional relationship type (see <see cref="Dos.Law.RelationType"/>).</summary>
    [JsonPropertyName("relation_type")]
    public string RelationType { get; set; } = string.Empty;

    /// <summary>Related document number.</summary>
    [JsonPropertyName("target_doc")]
    public string TargetDoc { get; set; } = string.Empty;

    /// <summary>Optional Canonical URI of the related document or node.</summary>
    [JsonPropertyName("target_uri")]
    public string? TargetUri { get; set; }

    /// <summary>Effective date (<c>YYYY-MM-DD</c>) of the modification.</summary>
    [JsonPropertyName("effective_from")]
    public string EffectiveFrom { get; set; } = string.Empty;
}

/// <summary>
/// Matched character span <c>[Start, End)</c> within an <see cref="EvidenceItem.Excerpt"/>.
/// </summary>
public sealed class ExcerptHighlight
{
    /// <summary>Inclusive 0-based start character index.</summary>
    [JsonPropertyName("start")]
    public int Start { get; set; }

    /// <summary>Exclusive end character index.</summary>
    [JsonPropertyName("end")]
    public int End { get; set; }
}

/// <summary>
/// Single grounded legal provision citation inside an <see cref="EvidencePack"/>.
/// </summary>
public sealed class EvidenceItem
{
    /// <summary>Canonical ELI/AKN URI of the cited provision.</summary>
    [JsonPropertyName("node_uri")]
    public string NodeUri { get; set; } = string.Empty;

    /// <summary>Immutable provision version UUID.</summary>
    [JsonPropertyName("version_id")]
    public string VersionId { get; set; } = string.Empty;

    /// <summary>Official legal document number (e.g., <c>123/2020/ND-CP</c>).</summary>
    [JsonPropertyName("doc_number")]
    public string DocNumber { get; set; } = string.Empty;

    /// <summary>Medallion data quality tier (see <see cref="Dos.Law.QualityTier"/>).</summary>
    [JsonPropertyName("quality_tier")]
    public string QualityTier { get; set; } = string.Empty;

    /// <summary>Effectiveness status at query date (see <see cref="Dos.Law.EffectivenessStatus"/>).</summary>
    [JsonPropertyName("effectiveness_at_date")]
    public string EffectivenessAtDate { get; set; } = string.Empty;

    /// <summary>Two-element half-open validity interval <c>[effective_from, effective_to)</c>.</summary>
    [JsonPropertyName("valid_range")]
    public IReadOnlyList<string?> ValidRange { get; set; } = Array.Empty<string?>();

    /// <summary>Verbatim legal text excerpt.</summary>
    [JsonPropertyName("excerpt")]
    public string Excerpt { get; set; } = string.Empty;

    /// <summary>Official Vietnamese government source URL.</summary>
    [JsonPropertyName("official_url")]
    public string OfficialUrl { get; set; } = string.Empty;

    /// <summary>Related amending/repealing/guiding modifications.</summary>
    [JsonPropertyName("related_modifications")]
    public IReadOnlyList<RelatedModification> RelatedModifications { get; set; } = Array.Empty<RelatedModification>();

    /// <summary>Optional display title of the cited document.</summary>
    [JsonPropertyName("title")]
    public string? Title { get; set; }

    /// <summary>Optional canonical document type code.</summary>
    [JsonPropertyName("doc_type")]
    public string? DocType { get; set; }

    /// <summary>Optional Vietnamese label for <see cref="DocType"/>.</summary>
    [JsonPropertyName("doc_type_label")]
    public string? DocTypeLabel { get; set; }

    /// <summary>Optional issuing authority.</summary>
    [JsonPropertyName("issuer")]
    public string? Issuer { get; set; }

    /// <summary>Optional promulgation date (<c>YYYY-MM-DD</c>).</summary>
    [JsonPropertyName("issued_date")]
    public string? IssuedDate { get; set; }

    /// <summary>Optional initial effective date (<c>YYYY-MM-DD</c>).</summary>
    [JsonPropertyName("effective_date")]
    public string? EffectiveDate { get; set; }

    /// <summary>Optional domain slugs.</summary>
    [JsonPropertyName("domains")]
    public IReadOnlyList<string>? Domains { get; set; }

    /// <summary>Optional formatted structural hierarchy path.</summary>
    [JsonPropertyName("breadcrumb")]
    public string? Breadcrumb { get; set; }

    /// <summary>Optional matched character highlight spans within <see cref="Excerpt"/>.</summary>
    [JsonPropertyName("highlights")]
    public IReadOnlyList<ExcerptHighlight>? Highlights { get; set; }

    /// <summary>Optional document-level jurisdiction scope (<c>central</c> or <c>provincial</c>).</summary>
    [JsonPropertyName("jurisdiction_scope")]
    public string? JurisdictionScope { get; set; }

    /// <summary>Optional canonical 64-slug province code for provincial instruments.</summary>
    [JsonPropertyName("province_code")]
    public string? ProvinceCode { get; set; }

    /// <summary>Optional Vietnamese display name for <see cref="ProvinceCode"/>.</summary>
    [JsonPropertyName("province_name")]
    public string? ProvinceName { get; set; }
}

/// <summary>
/// Grounded Legal Wiki summary item attached to an <see cref="EvidencePack"/>.
/// </summary>
public sealed class WikiContextItem
{
    /// <summary>Wiki page UUID.</summary>
    [JsonPropertyName("page_id")]
    public string PageId { get; set; } = string.Empty;

    /// <summary>Wiki page slug.</summary>
    [JsonPropertyName("slug")]
    public string Slug { get; set; } = string.Empty;

    /// <summary>Wiki page title.</summary>
    [JsonPropertyName("title")]
    public string Title { get; set; } = string.Empty;

    /// <summary>As-of date (<c>YYYY-MM-DD</c>).</summary>
    [JsonPropertyName("as_of_date")]
    public string AsOfDate { get; set; } = string.Empty;

    /// <summary>Verification status (see <see cref="Dos.Law.WikiVerificationStatus"/>).</summary>
    [JsonPropertyName("verification_status")]
    public string VerificationStatus { get; set; } = string.Empty;

    /// <summary>Grounded summary excerpt.</summary>
    [JsonPropertyName("summary_excerpt")]
    public string SummaryExcerpt { get; set; } = string.Empty;

    /// <summary>Source legal provision version UUIDs backing the summary.</summary>
    [JsonPropertyName("source_version_ids")]
    public IReadOnlyList<string> SourceVersionIds { get; set; } = Array.Empty<string>();
}

/// <summary>
/// Canonical structured response returned by grounded legal retrieval endpoints.
/// </summary>
public sealed class EvidencePack
{
    /// <summary>Target date (<c>YYYY-MM-DD</c>) evaluated for temporal effectiveness.</summary>
    [JsonPropertyName("query_as_of_date")]
    public string QueryAsOfDate { get; set; } = string.Empty;

    /// <summary>Agent safety mode (see <see cref="Dos.Law.AnswerMode"/>).</summary>
    [JsonPropertyName("answer_mode")]
    public string AnswerMode { get; set; } = string.Empty;

    /// <summary>Grounded evidence confidence level (see <see cref="ConfidenceLevel"/>).</summary>
    [JsonPropertyName("confidence")]
    public string Confidence { get; set; } = string.Empty;

    /// <summary>Matched grounded legal citations.</summary>
    [JsonPropertyName("evidence")]
    public IReadOnlyList<EvidenceItem> Evidence { get; set; } = Array.Empty<EvidenceItem>();

    /// <summary>Optional Legal Wiki context summaries.</summary>
    [JsonPropertyName("wiki_context")]
    public IReadOnlyList<WikiContextItem> WikiContext { get; set; } = Array.Empty<WikiContextItem>();

    /// <summary>Non-fatal warnings or caveats.</summary>
    [JsonPropertyName("warnings")]
    public IReadOnlyList<string> Warnings { get; set; } = Array.Empty<string>();
}

/// <summary>
/// Organization or individual profile used for statutory compliance lookups.
/// </summary>
public sealed class EntityProfile
{
    /// <summary>Business/legal entity classification (see <see cref="Dos.Law.EntityType"/>).</summary>
    [JsonPropertyName("entity_type")]
    public string EntityType { get; set; } = string.Empty;

    /// <summary>Optional VSIC/industry code.</summary>
    [JsonPropertyName("industry_code")]
    public string? IndustryCode { get; set; }

    /// <summary>Optional annual revenue in VND.</summary>
    [JsonPropertyName("annual_revenue_vnd")]
    public double? AnnualRevenueVnd { get; set; }

    /// <summary>Optional headcount.</summary>
    [JsonPropertyName("employee_count")]
    public int? EmployeeCount { get; set; }

    /// <summary>Optional region code.</summary>
    [JsonPropertyName("region_code")]
    public string? RegionCode { get; set; }

    /// <summary>Optional tax calculation method (see <see cref="Dos.Law.TaxMethod"/>).</summary>
    [JsonPropertyName("tax_method")]
    public string? TaxMethod { get; set; }
}

/// <summary>
/// Request payload for <c>POST /search</c> and MCP <c>search_laws</c>.
/// </summary>
public sealed class SearchLawsRequest
{
    /// <summary>Natural language legal query or document/article citation.</summary>
    [JsonPropertyName("query")]
    public string Query { get; set; } = string.Empty;

    /// <summary>Optional legal domain slugs (e.g., <c>["tax", "einvoice"]</c>).</summary>
    [JsonPropertyName("domains")]
    public IReadOnlyList<string>? Domains { get; set; }

    /// <summary>Optional point-in-time evaluation date (<c>YYYY-MM-DD</c>).</summary>
    [JsonPropertyName("as_of_date")]
    public string? AsOfDate { get; set; }

    /// <summary>Optional minimum data quality tier (<see cref="QualityTier"/>).</summary>
    [JsonPropertyName("min_tier")]
    public string? MinTier { get; set; }

    /// <summary>Optional maximum number of results (1..50).</summary>
    [JsonPropertyName("limit")]
    public int? Limit { get; set; }

    /// <summary>Optional territorial jurisdiction scope (<see cref="JurisdictionScope"/>).</summary>
    [JsonPropertyName("scope")]
    public string? Scope { get; set; }

    /// <summary>Optional canonical province slug or Vietnamese province name.</summary>
    [JsonPropertyName("province")]
    public string? Province { get; set; }

    /// <summary>Optional document type filter (see <see cref="CatalogDocTypeInput"/>).</summary>
    [JsonPropertyName("doc_type")]
    public string? DocType { get; set; }

    /// <summary>Optional effectiveness status filter (see <see cref="EffectivenessStatus"/>).</summary>
    [JsonPropertyName("status")]
    public string? Status { get; set; }

    /// <summary>Optional issuing authority filter (1..120 characters).</summary>
    [JsonPropertyName("issuer")]
    public string? Issuer { get; set; }

    /// <summary>Optional promulgation year filter (1945..2100).</summary>
    [JsonPropertyName("year")]
    public int? Year { get; set; }

    /// <summary>Optional target field scope (see <see cref="SearchInScope"/>).</summary>
    [JsonPropertyName("search_in")]
    public string? SearchIn { get; set; }
}

/// <summary>
/// Request parameters for <c>GET /article</c> and MCP <c>get_article</c>.
/// </summary>
public sealed class GetArticleRequest
{
    /// <summary>Canonical Legal URI of the target document or structural node.</summary>
    [JsonPropertyName("node_uri")]
    public string NodeUri { get; set; } = string.Empty;

    /// <summary>Optional point-in-time evaluation date (<c>YYYY-MM-DD</c>).</summary>
    [JsonPropertyName("as_of_date")]
    public string? AsOfDate { get; set; }
}

/// <summary>
/// Ancestor structural node in a document hierarchy returned by <c>GET /article</c>.
/// </summary>
public sealed class Breadcrumb
{
    /// <summary>Canonical URI of the ancestor node.</summary>
    [JsonPropertyName("node_uri")]
    public string NodeUri { get; set; } = string.Empty;

    /// <summary>Optional heading label for the ancestor node.</summary>
    [JsonPropertyName("heading")]
    public string? Heading { get; set; }
}

/// <summary>
/// Response from <c>GET /article</c>.
/// </summary>
public sealed class GetArticleResponse
{
    /// <summary>Ordered hierarchy breadcrumbs from root to parent.</summary>
    [JsonPropertyName("breadcrumbs")]
    public IReadOnlyList<Breadcrumb> Breadcrumbs { get; set; } = Array.Empty<Breadcrumb>();

    /// <summary>Grounded evidence pack containing the requested provision.</summary>
    [JsonPropertyName("evidence_pack")]
    public EvidencePack EvidencePack { get; set; } = new();
}

/// <summary>
/// Request parameters for <c>GET /as-of</c> and MCP <c>get_law_as_of</c>.
/// </summary>
public sealed class GetLawAsOfRequest
{
    /// <summary>Canonical document URI (<c>vn/{doc_type}/{year}/{normalized_number}</c>).</summary>
    [JsonPropertyName("doc_uri")]
    public string DocUri { get; set; } = string.Empty;

    /// <summary>Point-in-time evaluation date (<c>YYYY-MM-DD</c>).</summary>
    [JsonPropertyName("as_of_date")]
    public string AsOfDate { get; set; } = string.Empty;

    /// <summary>Optional localization preference (<c>vi</c> or <c>en</c>).</summary>
    [JsonPropertyName("locale")]
    public string? Locale { get; set; }
}

/// <summary>
/// Response from <c>GET /as-of</c>.
/// </summary>
public sealed class LawAsOfResponse
{
    /// <summary>Canonical document URI.</summary>
    [JsonPropertyName("doc_uri")]
    public string DocUri { get; set; } = string.Empty;

    /// <summary>Target date (<c>YYYY-MM-DD</c>).</summary>
    [JsonPropertyName("as_of_date")]
    public string AsOfDate { get; set; } = string.Empty;

    /// <summary>How the consolidated text was produced (<see cref="Dos.Law.ConsolidationType"/>).</summary>
    [JsonPropertyName("consolidation_type")]
    public string ConsolidationType { get; set; } = string.Empty;

    /// <summary>Official legal source disclaimer.</summary>
    [JsonPropertyName("official_source_disclaimer")]
    public string OfficialSourceDisclaimer { get; set; } = string.Empty;

    /// <summary>Grounded evidence pack for the point-in-time document view.</summary>
    [JsonPropertyName("evidence_pack")]
    public EvidencePack EvidencePack { get; set; } = new();
}

/// <summary>
/// Request payload for <c>POST /effectiveness</c> and MCP <c>check_effectiveness</c>.
/// </summary>
public sealed class CheckEffectivenessRequest
{
    /// <summary>Canonical document or structural node URI.</summary>
    [JsonPropertyName("doc_uri_or_node_uri")]
    public string DocUriOrNodeUri { get; set; } = string.Empty;

    /// <summary>Point-in-time evaluation date (<c>YYYY-MM-DD</c>).</summary>
    [JsonPropertyName("as_of_date")]
    public string AsOfDate { get; set; } = string.Empty;
}

/// <summary>
/// Temporal graph edge modifying a provision's effectiveness.
/// </summary>
public sealed class ModifyingEdge
{
    /// <summary>Graph edge UUID.</summary>
    [JsonPropertyName("edge_id")]
    public string EdgeId { get; set; } = string.Empty;

    /// <summary>Core directed relationship type (see <see cref="CoreRelationType"/>).</summary>
    [JsonPropertyName("relation_type")]
    public string RelationType { get; set; } = string.Empty;

    /// <summary>Source provision Canonical URI.</summary>
    [JsonPropertyName("source_node_uri")]
    public string SourceNodeUri { get; set; } = string.Empty;

    /// <summary>Effective date (<c>YYYY-MM-DD</c>).</summary>
    [JsonPropertyName("effective_from")]
    public string EffectiveFrom { get; set; } = string.Empty;
}

/// <summary>
/// Response from <c>POST /effectiveness</c>.
/// </summary>
public sealed class CheckEffectivenessResponse
{
    /// <summary>Evaluated Canonical URI.</summary>
    [JsonPropertyName("uri")]
    public string Uri { get; set; } = string.Empty;

    /// <summary>Evaluation date (<c>YYYY-MM-DD</c>).</summary>
    [JsonPropertyName("as_of_date")]
    public string AsOfDate { get; set; } = string.Empty;

    /// <summary>Resolved effectiveness status (see <see cref="Dos.Law.EffectivenessStatus"/>).</summary>
    [JsonPropertyName("effectiveness_status")]
    public string EffectivenessStatus { get; set; } = string.Empty;

    /// <summary>Half-open validity interval <c>[effective_from, effective_to)</c>, or <see langword="null"/>.</summary>
    [JsonPropertyName("valid_range")]
    public IReadOnlyList<string?>? ValidRange { get; set; }

    /// <summary>Temporal edges impacting this provision.</summary>
    [JsonPropertyName("modifying_edges")]
    public IReadOnlyList<ModifyingEdge> ModifyingEdges { get; set; } = Array.Empty<ModifyingEdge>();

    /// <summary>Non-fatal warnings.</summary>
    [JsonPropertyName("warnings")]
    public IReadOnlyList<string> Warnings { get; set; } = Array.Empty<string>();
}

/// <summary>
/// Request payload for <c>POST /compare</c> and MCP <c>compare_versions</c>.
/// </summary>
public sealed class CompareVersionsRequest
{
    /// <summary>Canonical structural node URI.</summary>
    [JsonPropertyName("node_uri")]
    public string NodeUri { get; set; } = string.Empty;

    /// <summary>Baseline comparison date (<c>YYYY-MM-DD</c>).</summary>
    [JsonPropertyName("date_a")]
    public string DateA { get; set; } = string.Empty;

    /// <summary>Target comparison date (<c>YYYY-MM-DD</c>).</summary>
    [JsonPropertyName("date_b")]
    public string DateB { get; set; } = string.Empty;
}

/// <summary>
/// Single diff hunk in a clause-level version comparison.
/// </summary>
public sealed class DiffHunk
{
    /// <summary>Diff operation (see <see cref="DiffOp"/>).</summary>
    [JsonPropertyName("op")]
    public string Op { get; set; } = string.Empty;

    /// <summary>Text at <c>date_a</c>, when applicable.</summary>
    [JsonPropertyName("text_a")]
    public string? TextA { get; set; }

    /// <summary>Text at <c>date_b</c>, when applicable.</summary>
    [JsonPropertyName("text_b")]
    public string? TextB { get; set; }
}

/// <summary>
/// Single word-level diff operation in a version comparison.
/// </summary>
public sealed class WordDiffOp
{
    /// <summary>Word diff operation type (see <see cref="WordDiffOpType"/>).</summary>
    [JsonPropertyName("type")]
    public string Type { get; set; } = string.Empty;

    /// <summary>Non-empty token or text segment.</summary>
    [JsonPropertyName("text")]
    public string Text { get; set; } = string.Empty;
}

/// <summary>
/// Response from <c>POST /compare</c>.
/// </summary>
public sealed class CompareVersionsResponse
{
    /// <summary>Canonical node URI compared.</summary>
    [JsonPropertyName("node_uri")]
    public string NodeUri { get; set; } = string.Empty;

    /// <summary>Baseline comparison date (<c>YYYY-MM-DD</c>).</summary>
    [JsonPropertyName("date_a")]
    public string DateA { get; set; } = string.Empty;

    /// <summary>Target comparison date (<c>YYYY-MM-DD</c>).</summary>
    [JsonPropertyName("date_b")]
    public string DateB { get; set; } = string.Empty;

    /// <summary>Version UUID at <c>date_a</c>, or <see langword="null"/>.</summary>
    [JsonPropertyName("version_a_id")]
    public string? VersionAId { get; set; }

    /// <summary>Version UUID at <c>date_b</c>, or <see langword="null"/>.</summary>
    [JsonPropertyName("version_b_id")]
    public string? VersionBId { get; set; }

    /// <summary>Whether the provision changed between the two dates.</summary>
    [JsonPropertyName("changed")]
    public bool Changed { get; set; }

    /// <summary>Structured clause-level diff hunks.</summary>
    [JsonPropertyName("diff_hunks")]
    public IReadOnlyList<DiffHunk> DiffHunks { get; set; } = Array.Empty<DiffHunk>();

    /// <summary>Optional word-level diff operations.</summary>
    [JsonPropertyName("word_diff_ops")]
    public IReadOnlyList<WordDiffOp>? WordDiffOps { get; set; }

    /// <summary>Optional official document number of the amending instrument.</summary>
    [JsonPropertyName("amending_doc_number")]
    public string? AmendingDocNumber { get; set; }

    /// <summary>Optional Canonical document URI of the amending instrument.</summary>
    [JsonPropertyName("amending_doc_uri")]
    public string? AmendingDocUri { get; set; }

    /// <summary>Optional effective date (<c>YYYY-MM-DD</c>) of the amendment.</summary>
    [JsonPropertyName("amendment_effective_date")]
    public string? AmendmentEffectiveDate { get; set; }

    /// <summary>Optional effective date (<c>YYYY-MM-DD</c>) of the prior version.</summary>
    [JsonPropertyName("prior_version_date")]
    public string? PriorVersionDate { get; set; }
}

/// <summary>
/// Request payload for <c>POST /related</c> and MCP <c>get_related_laws</c>.
/// </summary>
public sealed class GetRelatedLawsRequest
{
    /// <summary>Root Canonical document URI.</summary>
    [JsonPropertyName("doc_uri")]
    public string DocUri { get; set; } = string.Empty;

    /// <summary>Optional relation type filters (see <see cref="CoreRelationType"/>).</summary>
    [JsonPropertyName("relation_types")]
    public IReadOnlyList<string>? RelationTypes { get; set; }

    /// <summary>Optional graph traversal depth (1..3).</summary>
    [JsonPropertyName("depth")]
    public int? Depth { get; set; }
}

/// <summary>
/// Directed temporal relationship edge between legal nodes.
/// </summary>
public sealed class RelatedLawEdge
{
    /// <summary>Graph edge UUID.</summary>
    [JsonPropertyName("edge_id")]
    public string EdgeId { get; set; } = string.Empty;

    /// <summary>Source Canonical URI.</summary>
    [JsonPropertyName("source_node_uri")]
    public string SourceNodeUri { get; set; } = string.Empty;

    /// <summary>Target Canonical URI.</summary>
    [JsonPropertyName("target_node_uri")]
    public string TargetNodeUri { get; set; } = string.Empty;

    /// <summary>Directed relationship type (see <see cref="CoreRelationType"/>).</summary>
    [JsonPropertyName("relation_type")]
    public string RelationType { get; set; } = string.Empty;

    /// <summary>Half-open validity interval <c>[effective_from, effective_to)</c>.</summary>
    [JsonPropertyName("valid_range")]
    public IReadOnlyList<string?> ValidRange { get; set; } = Array.Empty<string?>();

    /// <summary>Edge confidence score (0..1).</summary>
    [JsonPropertyName("confidence")]
    public double Confidence { get; set; }
}

/// <summary>
/// Response from <c>POST /related</c>.
/// </summary>
public sealed class GetRelatedLawsResponse
{
    /// <summary>Root Canonical document URI.</summary>
    [JsonPropertyName("root_doc_uri")]
    public string RootDocUri { get; set; } = string.Empty;

    /// <summary>Traversed graph depth.</summary>
    [JsonPropertyName("depth")]
    public int Depth { get; set; }

    /// <summary>Discovered relationship edges.</summary>
    [JsonPropertyName("edges")]
    public IReadOnlyList<RelatedLawEdge> Edges { get; set; } = Array.Empty<RelatedLawEdge>();
}

/// <summary>
/// Request payload for <c>POST /recent-changes</c> and MCP <c>get_recent_changes</c>.
/// </summary>
public sealed class GetRecentChangesRequest
{
    /// <summary>Inclusive start date (<c>YYYY-MM-DD</c>).</summary>
    [JsonPropertyName("since_date")]
    public string SinceDate { get; set; } = string.Empty;

    /// <summary>Optional legal domain filter slugs.</summary>
    [JsonPropertyName("domains")]
    public IReadOnlyList<string>? Domains { get; set; }

    /// <summary>Optional minimum impact level filter (see <see cref="Dos.Law.ImpactLevel"/>).</summary>
    [JsonPropertyName("impact_level")]
    public string? ImpactLevel { get; set; }
}

/// <summary>
/// Entry in the recent or upcoming legal changes feed.
/// </summary>
public sealed class RecentChange
{
    /// <summary>Canonical document URI.</summary>
    [JsonPropertyName("doc_uri")]
    public string DocUri { get; set; } = string.Empty;

    /// <summary>Official document number.</summary>
    [JsonPropertyName("doc_number")]
    public string DocNumber { get; set; } = string.Empty;

    /// <summary>Document title.</summary>
    [JsonPropertyName("title")]
    public string Title { get; set; } = string.Empty;

    /// <summary>Change classification (see <see cref="RecentChangeType"/>).</summary>
    [JsonPropertyName("change_type")]
    public string ChangeType { get; set; } = string.Empty;

    /// <summary>Effective date (<c>YYYY-MM-DD</c>).</summary>
    [JsonPropertyName("effective_from")]
    public string EffectiveFrom { get; set; } = string.Empty;

    /// <summary>Impact significance (see <see cref="Dos.Law.ImpactLevel"/>).</summary>
    [JsonPropertyName("impact_level")]
    public string ImpactLevel { get; set; } = string.Empty;

    /// <summary>True when pending final human review.</summary>
    [JsonPropertyName("preliminary")]
    public bool Preliminary { get; set; }

    /// <summary>Assigned legal domain slugs.</summary>
    [JsonPropertyName("domains")]
    public IReadOnlyList<string> Domains { get; set; } = Array.Empty<string>();
}

/// <summary>
/// Response from <c>POST /recent-changes</c>.
/// </summary>
public sealed class GetRecentChangesResponse
{
    /// <summary>Queried start date (<c>YYYY-MM-DD</c>).</summary>
    [JsonPropertyName("since_date")]
    public string SinceDate { get; set; } = string.Empty;

    /// <summary>Matching legal change entries.</summary>
    [JsonPropertyName("changes")]
    public IReadOnlyList<RecentChange> Changes { get; set; } = Array.Empty<RecentChange>();
}

/// <summary>
/// Query parameters for <c>GET /catalog</c>.
/// </summary>
public sealed class BrowseCatalogRequest
{
    /// <summary>Optional legal domain slug.</summary>
    [JsonPropertyName("domain")]
    public string? Domain { get; set; }

    /// <summary>Optional document type filter (see <see cref="CatalogDocTypeInput"/>).</summary>
    [JsonPropertyName("doc_type")]
    public string? DocType { get; set; }

    /// <summary>Optional point-in-time evaluation date (<c>YYYY-MM-DD</c>).</summary>
    [JsonPropertyName("as_of_date")]
    public string? AsOfDate { get; set; }

    /// <summary>Optional effectiveness status filter (see <see cref="EffectivenessStatus"/>).</summary>
    [JsonPropertyName("status")]
    public string? Status { get; set; }

    /// <summary>Optional issuing authority filter (1..120 characters).</summary>
    [JsonPropertyName("issuer")]
    public string? Issuer { get; set; }

    /// <summary>Optional promulgation year filter (1945..2100).</summary>
    [JsonPropertyName("year")]
    public int? Year { get; set; }

    /// <summary>Optional sort order (see <see cref="BrowseCatalogSort"/>).</summary>
    [JsonPropertyName("sort")]
    public string? Sort { get; set; }

    /// <summary>Optional 1-based page number.</summary>
    [JsonPropertyName("page")]
    public int? Page { get; set; }

    /// <summary>Optional page size.</summary>
    [JsonPropertyName("limit")]
    public int? Limit { get; set; }

    /// <summary>Optional territorial jurisdiction scope (see <see cref="JurisdictionScope"/>).</summary>
    [JsonPropertyName("scope")]
    public string? Scope { get; set; }

    /// <summary>Optional province slug or Vietnamese province name.</summary>
    [JsonPropertyName("province")]
    public string? Province { get; set; }

    /// <summary>Optional free-text search query (trimmed, max 160 characters).</summary>
    [JsonPropertyName("q")]
    public string? Q { get; set; }
}

/// <summary>
/// Aggregate facet count bucket in <see cref="CatalogFacets"/>.
/// </summary>
public sealed class CatalogFacetBucket
{
    /// <summary>Facet key.</summary>
    [JsonPropertyName("key")]
    public string Key { get; set; } = string.Empty;

    /// <summary>Human-readable display label.</summary>
    [JsonPropertyName("label")]
    public string Label { get; set; } = string.Empty;

    /// <summary>Matching document count.</summary>
    [JsonPropertyName("count")]
    public int Count { get; set; }
}

/// <summary>
/// Pagination metadata returned by <c>GET /catalog</c>.
/// </summary>
public sealed class CatalogPagination
{
    /// <summary>Current 1-based page number.</summary>
    [JsonPropertyName("page")]
    public int Page { get; set; }

    /// <summary>Requested page size.</summary>
    [JsonPropertyName("limit")]
    public int Limit { get; set; }

    /// <summary>Total matching items.</summary>
    [JsonPropertyName("total_items")]
    public int TotalItems { get; set; }

    /// <summary>Total available pages.</summary>
    [JsonPropertyName("total_pages")]
    public int TotalPages { get; set; }
}

/// <summary>
/// Aggregate facet counts returned by <c>GET /catalog</c>.
/// </summary>
public sealed class CatalogFacets
{
    /// <summary>Total matching documents.</summary>
    [JsonPropertyName("total_documents")]
    public int TotalDocuments { get; set; }

    /// <summary>Document counts grouped by domain.</summary>
    [JsonPropertyName("counts_by_domain")]
    public IReadOnlyList<CatalogFacetBucket> CountsByDomain { get; set; } = Array.Empty<CatalogFacetBucket>();

    /// <summary>Document counts grouped by document type.</summary>
    [JsonPropertyName("counts_by_doc_type")]
    public IReadOnlyList<CatalogFacetBucket> CountsByDocType { get; set; } = Array.Empty<CatalogFacetBucket>();

    /// <summary>Optional document counts grouped by territorial jurisdiction scope.</summary>
    [JsonPropertyName("counts_by_scope")]
    public IReadOnlyList<CatalogFacetBucket>? CountsByScope { get; set; }

    /// <summary>Optional document counts grouped by province.</summary>
    [JsonPropertyName("counts_by_province")]
    public IReadOnlyList<CatalogFacetBucket>? CountsByProvince { get; set; }
}

/// <summary>
/// Legal document summary entry in <see cref="CatalogResponse"/>.
/// </summary>
public sealed class CatalogItem
{
    /// <summary>Canonical document URI.</summary>
    [JsonPropertyName("doc_uri")]
    public string DocUri { get; set; } = string.Empty;

    /// <summary>Official document number.</summary>
    [JsonPropertyName("doc_number")]
    public string DocNumber { get; set; } = string.Empty;

    /// <summary>Document display title.</summary>
    [JsonPropertyName("title")]
    public string Title { get; set; } = string.Empty;

    /// <summary>Canonical document type code.</summary>
    [JsonPropertyName("doc_type")]
    public string DocType { get; set; } = string.Empty;

    /// <summary>Human-readable Vietnamese label for <see cref="DocType"/>.</summary>
    [JsonPropertyName("doc_type_label")]
    public string DocTypeLabel { get; set; } = string.Empty;

    /// <summary>Issuing authority.</summary>
    [JsonPropertyName("issuer")]
    public string Issuer { get; set; } = string.Empty;

    /// <summary>Optional promulgation date (<c>YYYY-MM-DD</c>).</summary>
    [JsonPropertyName("issued_date")]
    public string? IssuedDate { get; set; }

    /// <summary>Optional initial effective date (<c>YYYY-MM-DD</c>).</summary>
    [JsonPropertyName("effective_date")]
    public string? EffectiveDate { get; set; }

    /// <summary>Assigned legal domain slugs.</summary>
    [JsonPropertyName("domains")]
    public IReadOnlyList<string> Domains { get; set; } = Array.Empty<string>();

    /// <summary>Effectiveness status (see <see cref="Dos.Law.EffectivenessStatus"/>).</summary>
    [JsonPropertyName("effectiveness_status")]
    public string EffectivenessStatus { get; set; } = string.Empty;

    /// <summary>Optional official Vietnamese government source URL.</summary>
    [JsonPropertyName("official_url")]
    public string? OfficialUrl { get; set; }

    /// <summary>Medallion data quality tier (see <see cref="Dos.Law.QualityTier"/>).</summary>
    [JsonPropertyName("quality_tier")]
    public string QualityTier { get; set; } = string.Empty;

    /// <summary>Optional document-level jurisdiction scope (<c>central</c> or <c>provincial</c>).</summary>
    [JsonPropertyName("jurisdiction_scope")]
    public string? JurisdictionScope { get; set; }

    /// <summary>Optional canonical province slug.</summary>
    [JsonPropertyName("province_code")]
    public string? ProvinceCode { get; set; }

    /// <summary>Optional Vietnamese display name for <see cref="ProvinceCode"/>.</summary>
    [JsonPropertyName("province_name")]
    public string? ProvinceName { get; set; }
}

/// <summary>
/// Response from <c>GET /catalog</c>.
/// </summary>
public sealed class CatalogResponse
{
    /// <summary>Matching catalog document summaries.</summary>
    [JsonPropertyName("items")]
    public IReadOnlyList<CatalogItem> Items { get; set; } = Array.Empty<CatalogItem>();

    /// <summary>Pagination metadata.</summary>
    [JsonPropertyName("pagination")]
    public CatalogPagination Pagination { get; set; } = new();

    /// <summary>Aggregate facet counts.</summary>
    [JsonPropertyName("facets")]
    public CatalogFacets Facets { get; set; } = new();

    /// <summary>Evaluation date (<c>YYYY-MM-DD</c>).</summary>
    [JsonPropertyName("as_of_date")]
    public string AsOfDate { get; set; } = string.Empty;

    /// <summary>Optional flag indicating whether the catalog search fell back to a degraded execution path.</summary>
    [JsonPropertyName("degraded")]
    public bool? Degraded { get; set; }
}

/// <summary>
/// Request payload for <c>POST /wiki/topics</c> and MCP <c>get_wiki_topic</c>.
/// </summary>
public sealed class GetWikiTopicRequest
{
    /// <summary>Legal Wiki slug or natural-language topic query.</summary>
    [JsonPropertyName("slug_or_query")]
    public string SlugOrQuery { get; set; } = string.Empty;

    /// <summary>Optional flag to include stale wiki syntheses.</summary>
    [JsonPropertyName("include_stale")]
    public bool? IncludeStale { get; set; }
}

/// <summary>
/// Response from <c>POST /wiki/topics</c> and <c>GET /wiki/topics/{slug}</c>.
/// </summary>
public sealed class GetWikiTopicResponse
{
    /// <summary>Wiki page UUID.</summary>
    [JsonPropertyName("page_id")]
    public string PageId { get; set; } = string.Empty;

    /// <summary>Canonical wiki topic slug.</summary>
    [JsonPropertyName("slug")]
    public string Slug { get; set; } = string.Empty;

    /// <summary>Topic category.</summary>
    [JsonPropertyName("category")]
    public string Category { get; set; } = string.Empty;

    /// <summary>Topic display title.</summary>
    [JsonPropertyName("title")]
    public string Title { get; set; } = string.Empty;

    /// <summary>Markdown synthesis content.</summary>
    [JsonPropertyName("summary_md")]
    public string SummaryMd { get; set; } = string.Empty;

    /// <summary>Evaluation date (<c>YYYY-MM-DD</c>).</summary>
    [JsonPropertyName("as_of_date")]
    public string AsOfDate { get; set; } = string.Empty;

    /// <summary>Verification status (see <see cref="WikiVerificationStatus"/>).</summary>
    [JsonPropertyName("verification_status")]
    public string VerificationStatus { get; set; } = string.Empty;

    /// <summary>Optional explanation when <see cref="VerificationStatus"/> is <c>stale</c>.</summary>
    [JsonPropertyName("staleness_reason")]
    public string? StalenessReason { get; set; }

    /// <summary>Source legal provision version UUIDs backing the synthesis.</summary>
    [JsonPropertyName("source_version_ids")]
    public IReadOnlyList<string> SourceVersionIds { get; set; } = Array.Empty<string>();
}

/// <summary>
/// Request payload for <c>POST /citations/verify</c> and MCP <c>verify_citation</c>.
/// </summary>
public sealed class VerifyCitationRequest
{
    /// <summary>Legal assertion or claim to verify.</summary>
    [JsonPropertyName("claim_text")]
    public string ClaimText { get; set; } = string.Empty;

    /// <summary>Cited official document number (e.g., <c>123/2020/ND-CP</c>).</summary>
    [JsonPropertyName("cited_doc_number")]
    public string CitedDocNumber { get; set; } = string.Empty;

    /// <summary>Optional cited article/clause reference (e.g., <c>Điều 10</c>).</summary>
    [JsonPropertyName("cited_article")]
    public string? CitedArticle { get; set; }

    /// <summary>Optional point-in-time evaluation date (<c>YYYY-MM-DD</c>).</summary>
    [JsonPropertyName("as_of_date")]
    public string? AsOfDate { get; set; }
}

/// <summary>
/// Response from <c>POST /citations/verify</c>.
/// </summary>
public sealed class VerifyCitationResponse
{
    /// <summary>Verification verdict (see <see cref="CitationVerdict"/>).</summary>
    [JsonPropertyName("verdict")]
    public string Verdict { get; set; } = string.Empty;

    /// <summary>True when the cited provision exists in the legal corpus.</summary>
    [JsonPropertyName("citation_exists")]
    public bool CitationExists { get; set; }

    /// <summary>Whether the cited provision was effective on the evaluated date, or <see langword="null"/>.</summary>
    [JsonPropertyName("effective_on_date")]
    public bool? EffectiveOnDate { get; set; }

    /// <summary>Supporting grounded evidence pack.</summary>
    [JsonPropertyName("evidence_pack")]
    public EvidencePack EvidencePack { get; set; } = new();
}

/// <summary>
/// Request payload for <c>POST /compliance/obligations</c> and MCP <c>check_obligations</c>.
/// Supply either <see cref="EntityProfile"/> or <see cref="EntityProfileId"/>.
/// </summary>
public sealed class CheckObligationsRequest
{
    /// <summary>Inline entity profile for stateless lookup.</summary>
    [JsonPropertyName("entity_profile")]
    public EntityProfile? EntityProfile { get; set; }

    /// <summary>Saved tenant entity profile UUID.</summary>
    [JsonPropertyName("entity_profile_id")]
    public string? EntityProfileId { get; set; }

    /// <summary>Compliance period in <c>YYYY-MM</c> format.</summary>
    [JsonPropertyName("period_ym")]
    public string PeriodYM { get; set; } = string.Empty;
}

/// <summary>
/// Human-approved deterministic statutory compliance obligation.
/// </summary>
public sealed class ComplianceObligation
{
    /// <summary>Rule UUID.</summary>
    [JsonPropertyName("rule_id")]
    public string RuleId { get; set; } = string.Empty;

    /// <summary>Canonical rule code (e.g., <c>VAT_MONTHLY_FILING</c>).</summary>
    [JsonPropertyName("rule_code")]
    public string RuleCode { get; set; } = string.Empty;

    /// <summary>Legal domain slug.</summary>
    [JsonPropertyName("domain")]
    public string Domain { get; set; } = string.Empty;

    /// <summary>Display title of the obligation.</summary>
    [JsonPropertyName("title")]
    public string Title { get; set; } = string.Empty;

    /// <summary>Optional due date (<c>YYYY-MM-DD</c>).</summary>
    [JsonPropertyName("due_date")]
    public string? DueDate { get; set; }

    /// <summary>Approval status (e.g., <c>human_approved</c>).</summary>
    [JsonPropertyName("status")]
    public string Status { get; set; } = string.Empty;

    /// <summary>Source provision version UUIDs.</summary>
    [JsonPropertyName("source_version_ids")]
    public IReadOnlyList<string> SourceVersionIds { get; set; } = Array.Empty<string>();

    /// <summary>Structured rule metadata dictionary.</summary>
    [JsonPropertyName("details_jsonb")]
    public IReadOnlyDictionary<string, JsonElement> DetailsJsonb { get; set; } =
        new Dictionary<string, JsonElement>();
}

/// <summary>
/// Response from <c>POST /compliance/obligations</c>.
/// </summary>
public sealed class CheckObligationsResponse
{
    /// <summary>Evaluated compliance period (<c>YYYY-MM</c>).</summary>
    [JsonPropertyName("period_ym")]
    public string PeriodYM { get; set; } = string.Empty;

    /// <summary>Applicable statutory obligations.</summary>
    [JsonPropertyName("obligations")]
    public IReadOnlyList<ComplianceObligation> Obligations { get; set; } = Array.Empty<ComplianceObligation>();

    /// <summary>Non-fatal warnings.</summary>
    [JsonPropertyName("warnings")]
    public IReadOnlyList<string> Warnings { get; set; } = Array.Empty<string>();
}

/// <summary>
/// Request payload for <c>POST /compliance/impact</c> and MCP <c>assess_regulatory_impact</c>.
/// Supply either <see cref="NodeUri"/> or <see cref="DocUri"/>, and at least one of
/// <see cref="EntityProfile"/>, <see cref="EntityProfileId"/>, or <see cref="ProjectId"/>.
/// </summary>
public sealed class AssessRegulatoryImpactRequest
{
    /// <summary>Optional Canonical structural node URI (or document URI) to evaluate.</summary>
    [JsonPropertyName("node_uri")]
    public string? NodeUri { get; set; }

    /// <summary>Optional Canonical document URI to evaluate.</summary>
    [JsonPropertyName("doc_uri")]
    public string? DocUri { get; set; }

    /// <summary>Baseline evaluation date (<c>YYYY-MM-DD</c>); must be &lt;= <see cref="DateB"/>.</summary>
    [JsonPropertyName("date_a")]
    public string DateA { get; set; } = string.Empty;

    /// <summary>Target evaluation date (<c>YYYY-MM-DD</c>); must be &gt;= <see cref="DateA"/>.</summary>
    [JsonPropertyName("date_b")]
    public string DateB { get; set; } = string.Empty;

    /// <summary>Optional inline entity profile for stateless regulatory impact assessment.</summary>
    [JsonPropertyName("entity_profile")]
    public EntityProfile? EntityProfile { get; set; }

    /// <summary>Optional saved tenant entity profile UUID.</summary>
    [JsonPropertyName("entity_profile_id")]
    public string? EntityProfileId { get; set; }

    /// <summary>Optional saved tenant project UUID.</summary>
    [JsonPropertyName("project_id")]
    public string? ProjectId { get; set; }

    /// <summary>Optional legal domain filter slugs (maximum 20 items).</summary>
    [JsonPropertyName("domains")]
    public IReadOnlyList<string>? Domains { get; set; }
}

/// <summary>
/// Before-vs-after delta for a human-approved compliance obligation modified between <c>date_a</c> and <c>date_b</c>.
/// </summary>
public sealed class ModifiedObligationDelta
{
    /// <summary>Canonical rule code (e.g., <c>VAT_MONTHLY_FILING</c>).</summary>
    [JsonPropertyName("rule_code")]
    public string RuleCode { get; set; } = string.Empty;

    /// <summary>Legal domain slug.</summary>
    [JsonPropertyName("domain")]
    public string Domain { get; set; } = string.Empty;

    /// <summary>Display title of the obligation.</summary>
    [JsonPropertyName("title")]
    public string Title { get; set; } = string.Empty;

    /// <summary>Obligation snapshot at <c>date_a</c>.</summary>
    [JsonPropertyName("before")]
    public ComplianceObligation Before { get; set; } = new();

    /// <summary>Obligation snapshot at <c>date_b</c>.</summary>
    [JsonPropertyName("after")]
    public ComplianceObligation After { get; set; } = new();

    /// <summary>List of obligation field names that changed between <see cref="Before"/> and <see cref="After"/>.</summary>
    [JsonPropertyName("changed_fields")]
    public IReadOnlyList<string> ChangedFields { get; set; } = Array.Empty<string>();

    /// <summary>Human-readable summary of the obligation delta.</summary>
    [JsonPropertyName("change_summary")]
    public string ChangeSummary { get; set; } = string.Empty;
}

/// <summary>
/// Operative amending instrument that modified a legal provision between <c>date_a</c> and <c>date_b</c>.
/// </summary>
public sealed class OperativeAmendingAct
{
    /// <summary>Canonical document URI of the operative amending instrument.</summary>
    [JsonPropertyName("doc_uri")]
    public string DocUri { get; set; } = string.Empty;

    /// <summary>Optional official document number of the operative amending instrument.</summary>
    [JsonPropertyName("doc_number")]
    public string? DocNumber { get; set; }

    /// <summary>Optional effective date (<c>YYYY-MM-DD</c>) of the operative amending instrument.</summary>
    [JsonPropertyName("effective_date")]
    public string? EffectiveDate { get; set; }

    /// <summary>Optional temporal legal relationship type (e.g., <c>amends</c>, <c>replaces</c>).</summary>
    [JsonPropertyName("relation_type")]
    public string? RelationType { get; set; }

    /// <summary>Optional Canonical node URIs affected by this operative amending instrument.</summary>
    [JsonPropertyName("affected_node_uris")]
    public IReadOnlyList<string>? AffectedNodeUris { get; set; }
}

/// <summary>
/// Clause-level legal text diff summary attached to <see cref="AssessRegulatoryImpactResponse"/>.
/// </summary>
public sealed class RegulatoryImpactDiffSummary
{
    /// <summary>Canonical node URI compared.</summary>
    [JsonPropertyName("node_uri")]
    public string NodeUri { get; set; } = string.Empty;

    /// <summary>Version UUID at <c>date_a</c>, or <see langword="null"/>.</summary>
    [JsonPropertyName("version_a_id")]
    public string? VersionAId { get; set; }

    /// <summary>Version UUID at <c>date_b</c>, or <see langword="null"/>.</summary>
    [JsonPropertyName("version_b_id")]
    public string? VersionBId { get; set; }

    /// <summary>Whether the underlying legal provision changed between the two dates.</summary>
    [JsonPropertyName("changed")]
    public bool Changed { get; set; }

    /// <summary>Count of added diff hunks.</summary>
    [JsonPropertyName("added_hunks")]
    public int AddedHunks { get; set; }

    /// <summary>Count of deleted diff hunks.</summary>
    [JsonPropertyName("deleted_hunks")]
    public int DeletedHunks { get; set; }

    /// <summary>Count of replaced diff hunks.</summary>
    [JsonPropertyName("replaced_hunks")]
    public int ReplacedHunks { get; set; }

    /// <summary>Optional official document number of the amending instrument.</summary>
    [JsonPropertyName("amending_doc_number")]
    public string? AmendingDocNumber { get; set; }

    /// <summary>Optional Canonical document URI of the amending instrument.</summary>
    [JsonPropertyName("amending_doc_uri")]
    public string? AmendingDocUri { get; set; }

    /// <summary>Optional effective date (<c>YYYY-MM-DD</c>) of the amendment.</summary>
    [JsonPropertyName("amendment_effective_date")]
    public string? AmendmentEffectiveDate { get; set; }

    /// <summary>Optional operative amending acts behind the text change (excluding consolidated VBHN sources).</summary>
    [JsonPropertyName("operative_amending_acts")]
    public IReadOnlyList<OperativeAmendingAct>? OperativeAmendingActs { get; set; }

    /// <summary>Optional official document number of the consolidated text (VBHN) source.</summary>
    [JsonPropertyName("consolidated_source_doc_number")]
    public string? ConsolidatedSourceDocNumber { get; set; }

    /// <summary>Optional Canonical document URI of the consolidated text (VBHN) source.</summary>
    [JsonPropertyName("consolidated_source_doc_uri")]
    public string? ConsolidatedSourceDocUri { get; set; }

    /// <summary>Optional effective date (<c>YYYY-MM-DD</c>) of the consolidated text (VBHN) source.</summary>
    [JsonPropertyName("consolidated_source_effective_date")]
    public string? ConsolidatedSourceEffectiveDate { get; set; }
}

/// <summary>
/// Response from <c>POST /compliance/impact</c> and MCP <c>assess_regulatory_impact</c>.
/// </summary>
public sealed class AssessRegulatoryImpactResponse
{
    /// <summary>Resolved Canonical target URI evaluated.</summary>
    [JsonPropertyName("target_uri")]
    public string TargetUri { get; set; } = string.Empty;

    /// <summary>Baseline evaluation date (<c>YYYY-MM-DD</c>).</summary>
    [JsonPropertyName("date_a")]
    public string DateA { get; set; } = string.Empty;

    /// <summary>Target evaluation date (<c>YYYY-MM-DD</c>).</summary>
    [JsonPropertyName("date_b")]
    public string DateB { get; set; } = string.Empty;

    /// <summary>Overall regulatory impact severity (see <see cref="RegulatoryImpactLevel"/>).</summary>
    [JsonPropertyName("impact_level")]
    public string ImpactLevel { get; set; } = string.Empty;

    /// <summary>Optional regulatory impact basis classification (see <see cref="RegulatoryImpactBasis"/>).</summary>
    [JsonPropertyName("impact_basis")]
    public string? ImpactBasis { get; set; }

    /// <summary>Newly applicable human-approved obligations introduced between <c>date_a</c> and <c>date_b</c>.</summary>
    [JsonPropertyName("added_obligations")]
    public IReadOnlyList<ComplianceObligation> AddedObligations { get; set; } = Array.Empty<ComplianceObligation>();

    /// <summary>Existing human-approved obligations modified between <c>date_a</c> and <c>date_b</c>.</summary>
    [JsonPropertyName("modified_obligations")]
    public IReadOnlyList<ModifiedObligationDelta> ModifiedObligations { get; set; } = Array.Empty<ModifiedObligationDelta>();

    /// <summary>Previously applicable obligations no longer in force at <c>date_b</c>.</summary>
    [JsonPropertyName("removed_obligations")]
    public IReadOnlyList<ComplianceObligation> RemovedObligations { get; set; } = Array.Empty<ComplianceObligation>();

    /// <summary>Distinct canonical rule codes affected by the regulatory change.</summary>
    [JsonPropertyName("affected_rule_codes")]
    public IReadOnlyList<string> AffectedRuleCodes { get; set; } = Array.Empty<string>();

    /// <summary>Recommended compliance action items.</summary>
    [JsonPropertyName("action_items")]
    public IReadOnlyList<string> ActionItems { get; set; } = Array.Empty<string>();

    /// <summary>Transition guidance and grandfathering notes.</summary>
    [JsonPropertyName("transition_notes")]
    public IReadOnlyList<string> TransitionNotes { get; set; } = Array.Empty<string>();

    /// <summary>Correlated clause-level legal text diff summary.</summary>
    [JsonPropertyName("diff_summary")]
    public RegulatoryImpactDiffSummary DiffSummary { get; set; } = new();

    /// <summary>Source provision version UUIDs backing the assessment.</summary>
    [JsonPropertyName("source_version_ids")]
    public IReadOnlyList<string> SourceVersionIds { get; set; } = Array.Empty<string>();

    /// <summary>Always <see langword="true"/>: deterministic impact assessments require human legal review before execution.</summary>
    [JsonPropertyName("human_review_required")]
    public bool HumanReviewRequired { get; set; }

    /// <summary>Non-fatal warnings.</summary>
    [JsonPropertyName("warnings")]
    public IReadOnlyList<string> Warnings { get; set; } = Array.Empty<string>();
}

/// <summary>
/// Request payload for <c>POST /watch/subscriptions</c> and MCP <c>subscribe_changes</c>.
/// Note: <c>tenant_org_id</c> is bound exclusively server-side and is intentionally absent from this type.
/// </summary>
public sealed class SubscribeChangesRequest
{
    /// <summary>Optional subscribed legal domain slugs (may be empty when <see cref="DocUris"/> or <c>business_risk_mst</c> scope is provided).</summary>
    [JsonPropertyName("domains")]
    public IReadOnlyList<string>? Domains { get; set; }

    /// <summary>Optional specific Canonical document URIs to watch.</summary>
    [JsonPropertyName("doc_uris")]
    public IReadOnlyList<string>? DocUris { get; set; }

    /// <summary>Optional saved entity profile UUID to watch for impacted obligations.</summary>
    [JsonPropertyName("entity_profile_id")]
    public string? EntityProfileId { get; set; }

    /// <summary>Optional destination HTTPS webhook endpoint URL (<see langword="null"/> or omitted for <c>in_app_only</c>).</summary>
    [JsonPropertyName("webhook_url")]
    public string? WebhookUrl { get; set; }

    /// <summary>Optional subscription scope (see <see cref="WatchSubscriptionScope"/>: <c>legal</c>, <c>business_risk_mst</c>, or <c>both</c>).</summary>
    [JsonPropertyName("subscription_scope")]
    public string? SubscriptionScope { get; set; }

    /// <summary>Optional notification delivery mode (see <see cref="WatchDeliveryMode"/>: <c>in_app_only</c> or <c>webhook</c>).</summary>
    [JsonPropertyName("delivery_mode")]
    public string? DeliveryMode { get; set; }
}

/// <summary>
/// Response from <c>POST /watch/subscriptions</c>.
/// </summary>
public sealed class SubscribeChangesResponse
{
    /// <summary>Created subscription UUID.</summary>
    [JsonPropertyName("subscription_id")]
    public string SubscriptionId { get; set; } = string.Empty;

    /// <summary>Subscribed legal domains.</summary>
    [JsonPropertyName("domains")]
    public IReadOnlyList<string> Domains { get; set; } = Array.Empty<string>();

    /// <summary>Subscribed document URIs.</summary>
    [JsonPropertyName("doc_uris")]
    public IReadOnlyList<string> DocUris { get; set; } = Array.Empty<string>();

    /// <summary>Associated entity profile UUID, if any.</summary>
    [JsonPropertyName("entity_profile_id")]
    public string? EntityProfileId { get; set; }

    /// <summary>Sanitized destination webhook hostname, or <see langword="null"/> when <c>in_app_only</c>.</summary>
    [JsonPropertyName("webhook_url_host")]
    public string? WebhookUrlHost { get; set; }

    /// <summary>One-time HMAC-SHA256 signing secret returned upon creation, or <see langword="null"/> when <c>in_app_only</c>.</summary>
    [JsonPropertyName("signing_secret_once")]
    public string? SigningSecretOnce { get; set; }

    /// <summary>Optional subscription scope (see <see cref="WatchSubscriptionScope"/>).</summary>
    [JsonPropertyName("subscription_scope")]
    public string? SubscriptionScope { get; set; }

    /// <summary>Optional delivery mode (see <see cref="WatchDeliveryMode"/>).</summary>
    [JsonPropertyName("delivery_mode")]
    public string? DeliveryMode { get; set; }

    /// <summary>ISO-8601 UTC creation timestamp.</summary>
    [JsonPropertyName("created_at")]
    public string CreatedAt { get; set; } = string.Empty;
}

/// <summary>
/// Summary of an active Legal Watch subscription.
/// </summary>
public sealed class WatchSubscription
{
    /// <summary>Subscription UUID.</summary>
    [JsonPropertyName("subscription_id")]
    public string SubscriptionId { get; set; } = string.Empty;

    /// <summary>Subscribed legal domains.</summary>
    [JsonPropertyName("domains")]
    public IReadOnlyList<string> Domains { get; set; } = Array.Empty<string>();

    /// <summary>Subscribed document URIs.</summary>
    [JsonPropertyName("doc_uris")]
    public IReadOnlyList<string> DocUris { get; set; } = Array.Empty<string>();

    /// <summary>Associated entity profile UUID, if any.</summary>
    [JsonPropertyName("entity_profile_id")]
    public string? EntityProfileId { get; set; }

    /// <summary>Sanitized destination webhook hostname, or <see langword="null"/> when <c>in_app_only</c>.</summary>
    [JsonPropertyName("webhook_url_host")]
    public string? WebhookUrlHost { get; set; }

    /// <summary>Optional subscription scope (see <see cref="WatchSubscriptionScope"/>).</summary>
    [JsonPropertyName("subscription_scope")]
    public string? SubscriptionScope { get; set; }

    /// <summary>Optional delivery mode (see <see cref="WatchDeliveryMode"/>).</summary>
    [JsonPropertyName("delivery_mode")]
    public string? DeliveryMode { get; set; }

    /// <summary>Whether the subscription is currently active.</summary>
    [JsonPropertyName("active")]
    public bool? Active { get; set; }

    /// <summary>ISO-8601 UTC creation timestamp.</summary>
    [JsonPropertyName("created_at")]
    public string CreatedAt { get; set; } = string.Empty;
}

/// <summary>
/// Response from <c>GET /watch/subscriptions</c>.
/// </summary>
public sealed class ListWatchSubscriptionsResponse
{
    /// <summary>Active subscriptions owned by the authenticated tenant.</summary>
    [JsonPropertyName("subscriptions")]
    public IReadOnlyList<WatchSubscription> Subscriptions { get; set; } = Array.Empty<WatchSubscription>();
}

/// <summary>
/// Response from <c>DELETE /watch/subscriptions/{id}</c>.
/// </summary>
public sealed class DeleteWatchSubscriptionResponse
{
    /// <summary>True when the subscription was deleted.</summary>
    [JsonPropertyName("deleted")]
    public bool Deleted { get; set; }
}

/// <summary>
/// Request payload for <c>POST /feedback</c>.
/// </summary>
public sealed class SubmitFeedbackRequest
{
    /// <summary>Feedback category (see <see cref="FeedbackCategory"/>).</summary>
    [JsonPropertyName("category")]
    public string Category { get; set; } = string.Empty;

    /// <summary>Concise description of the legal issue or observation.</summary>
    [JsonPropertyName("summary")]
    public string Summary { get; set; } = string.Empty;

    /// <summary>Optional Canonical URI of the affected node.</summary>
    [JsonPropertyName("node_uri")]
    public string? NodeUri { get; set; }

    /// <summary>Optional affected official document number.</summary>
    [JsonPropertyName("doc_number")]
    public string? DocNumber { get; set; }

    /// <summary>Optional target date (<c>YYYY-MM-DD</c>).</summary>
    [JsonPropertyName("as_of_date")]
    public string? AsOfDate { get; set; }

    /// <summary>Optional official reference URL.</summary>
    [JsonPropertyName("official_reference_url")]
    public string? OfficialReferenceUrl { get; set; }

    /// <summary>Optional practitioner role (see <see cref="Dos.Law.PractitionerRole"/>).</summary>
    [JsonPropertyName("practitioner_role")]
    public string? PractitionerRole { get; set; }
}

/// <summary>
/// Receipt returned by <c>POST /feedback</c>.
/// </summary>
public sealed class FeedbackSubmissionReceipt
{
    /// <summary>Feedback ticket UUID.</summary>
    [JsonPropertyName("ticketId")]
    public string TicketId { get; set; } = string.Empty;

    /// <summary>Queue status (e.g., <c>queued_for_review</c>).</summary>
    [JsonPropertyName("status")]
    public string Status { get; set; } = string.Empty;

    /// <summary>ISO-8601 UTC submission timestamp.</summary>
    [JsonPropertyName("submittedAt")]
    public string SubmittedAt { get; set; } = string.Empty;

    /// <summary>Submitted feedback category.</summary>
    [JsonPropertyName("category")]
    public string Category { get; set; } = string.Empty;

    /// <summary>Sanitized target reference.</summary>
    [JsonPropertyName("sanitizedTarget")]
    public string SanitizedTarget { get; set; } = string.Empty;

    /// <summary>Whether submitted in preview mode.</summary>
    [JsonPropertyName("previewMode")]
    public bool PreviewMode { get; set; }
}

/// <summary>
/// Request payload for <c>POST /annotations</c>.
/// </summary>
public sealed class CreateAnnotationRequest
{
    /// <summary>Annotation classification (see <see cref="AnnotationKind"/>).</summary>
    [JsonPropertyName("kind")]
    public string Kind { get; set; } = string.Empty;

    /// <summary>Canonical URI being annotated.</summary>
    [JsonPropertyName("node_uri")]
    public string NodeUri { get; set; } = string.Empty;

    /// <summary>Annotation title.</summary>
    [JsonPropertyName("title")]
    public string Title { get; set; } = string.Empty;

    /// <summary>Optional note body.</summary>
    [JsonPropertyName("note_body")]
    public string? NoteBody { get; set; }
}

/// <summary>
/// Tenant-isolated legal bookmark, note, or watchlist entry.
/// </summary>
public sealed class TenantAnnotation
{
    /// <summary>Annotation UUID.</summary>
    [JsonPropertyName("id")]
    public string Id { get; set; } = string.Empty;

    /// <summary>Annotation classification (see <see cref="AnnotationKind"/>).</summary>
    [JsonPropertyName("kind")]
    public string Kind { get; set; } = string.Empty;

    /// <summary>Annotated Canonical URI.</summary>
    [JsonPropertyName("nodeUri")]
    public string NodeUri { get; set; } = string.Empty;

    /// <summary>Annotation title.</summary>
    [JsonPropertyName("title")]
    public string Title { get; set; } = string.Empty;

    /// <summary>Optional note body.</summary>
    [JsonPropertyName("noteBody")]
    public string? NoteBody { get; set; }

    /// <summary>ISO-8601 UTC last-updated timestamp.</summary>
    [JsonPropertyName("updatedAt")]
    public string UpdatedAt { get; set; } = string.Empty;
}

/// <summary>
/// Response from <c>DELETE /annotations/{id}</c>.
/// </summary>
public sealed class DeleteAnnotationResponse
{
    /// <summary>True when the annotation was deleted.</summary>
    [JsonPropertyName("deleted")]
    public bool Deleted { get; set; }
}

/// <summary>
/// Flat discriminated Legal Watch and Business Risk webhook event payload.
/// </summary>
public sealed class WebhookEvent
{
    /// <summary>Webhook event type discriminator (see <see cref="Dos.Law.WebhookEventType"/>).</summary>
    [JsonPropertyName("event_type")]
    public string EventType { get; set; } = string.Empty;

    /// <summary>Unique delivery UUID.</summary>
    [JsonPropertyName("delivery_id")]
    public string DeliveryId { get; set; } = string.Empty;

    /// <summary>ISO-8601 UTC occurrence timestamp.</summary>
    [JsonPropertyName("occurred_at")]
    public string OccurredAt { get; set; } = string.Empty;

    /// <summary>Optional Canonical document URI.</summary>
    [JsonPropertyName("doc_uri")]
    public string? DocUri { get; set; }

    /// <summary>Optional Canonical structural node URI.</summary>
    [JsonPropertyName("node_uri")]
    public string? NodeUri { get; set; }

    /// <summary>Optional official document number.</summary>
    [JsonPropertyName("doc_number")]
    public string? DocNumber { get; set; }

    /// <summary>Optional legal domain slugs.</summary>
    [JsonPropertyName("domains")]
    public IReadOnlyList<string>? Domains { get; set; }

    /// <summary>Optional effective date (<c>YYYY-MM-DD</c>).</summary>
    [JsonPropertyName("effective_from")]
    public string? EffectiveFrom { get; set; }

    /// <summary>Optional impacted entity profile slugs for <c>legal.obligation.impacted</c> events.</summary>
    [JsonPropertyName("affected_entity_profiles")]
    public IReadOnlyList<string>? AffectedEntityProfiles { get; set; }

    /// <summary>Optional Gold verification flag.</summary>
    [JsonPropertyName("gold_verified")]
    public bool? GoldVerified { get; set; }

    /// <summary>Optional preliminary notice flag.</summary>
    [JsonPropertyName("preliminary")]
    public bool? Preliminary { get; set; }

    /// <summary>Optional human-readable event summary.</summary>
    [JsonPropertyName("summary")]
    public string? Summary { get; set; }

    /// <summary>Optional Vietnamese tax code (MST/HKD) for Business Risk webhook events.</summary>
    [JsonPropertyName("tax_code")]
    public string? TaxCode { get; set; }

    /// <summary>Optional taxpayer registration status code (see <see cref="Dos.Law.TaxStatusCode"/>) for Business Risk webhook events.</summary>
    [JsonPropertyName("tax_status_code")]
    public string? TaxStatusCode { get; set; }

    /// <summary>Optional previous taxpayer status code for <c>business.status.changed</c> events.</summary>
    [JsonPropertyName("previous_tax_status_code")]
    public string? PreviousTaxStatusCode { get; set; }

    /// <summary>Optional verified risk evidence provenance signal for Business Risk webhook events.</summary>
    [JsonPropertyName("provenance")]
    public RiskEvidenceSignal? Provenance { get; set; }
}

/// <summary>
/// Response from <c>GET /entitlements</c> describing the authenticated tenant's commercial tier and MST watchlist plan.
/// </summary>
public sealed class LawEntitlementsResponse
{
    /// <summary>Commercial Gateway tier (see <see cref="LawCommercialTier"/>).</summary>
    [JsonPropertyName("tier")]
    public string Tier { get; set; } = string.Empty;

    /// <summary>Orthogonal MST watchlist subscription plan (see <see cref="Dos.Law.WatchlistPlan"/>).</summary>
    [JsonPropertyName("watchlist_plan")]
    public string WatchlistPlan { get; set; } = string.Empty;

    /// <summary>Maximum number of MSTs allowed in the tenant's watchlist (5..500).</summary>
    [JsonPropertyName("watchlist_max_msts")]
    public int WatchlistMaxMsts { get; set; }

    /// <summary>Whether the authenticated key can perform write mutations.</summary>
    [JsonPropertyName("can_write")]
    public bool CanWrite { get; set; }
}

/// <summary>
/// Uniform Business Risk evidence provenance signal shared across risk lookups, invoice checks, watch alerts, and webhooks.
/// </summary>
public sealed class RiskEvidenceSignal
{
    /// <summary>Canonical evidence record UUID.</summary>
    [JsonPropertyName("record_id")]
    public string RecordId { get; set; } = string.Empty;

    /// <summary>Notice category (see <see cref="BusinessRiskNoticeType"/>).</summary>
    [JsonPropertyName("notice_type")]
    public string NoticeType { get; set; } = string.Empty;

    /// <summary>Official public bulletin source name.</summary>
    [JsonPropertyName("source_name")]
    public string SourceName { get; set; } = string.Empty;

    /// <summary>Official notice or decision number.</summary>
    [JsonPropertyName("notice_number")]
    public string NoticeNumber { get; set; } = string.Empty;

    /// <summary>Issuing tax, social insurance, or regulatory authority.</summary>
    [JsonPropertyName("issuing_authority")]
    public string IssuingAuthority { get; set; } = string.Empty;

    /// <summary>Notice publication date (<c>YYYY-MM-DD</c>).</summary>
    [JsonPropertyName("notice_date")]
    public string NoticeDate { get; set; } = string.Empty;

    /// <summary>Optional effective start date (<c>YYYY-MM-DD</c>).</summary>
    [JsonPropertyName("effective_from")]
    public string? EffectiveFrom { get; set; }

    /// <summary>Optional effective end date (<c>YYYY-MM-DD</c>).</summary>
    [JsonPropertyName("effective_to")]
    public string? EffectiveTo { get; set; }

    /// <summary>Verbatim status summary from the official notice.</summary>
    [JsonPropertyName("status_summary_verbatim")]
    public string StatusSummaryVerbatim { get; set; } = string.Empty;

    /// <summary>Optional monetary amount in VND, when applicable.</summary>
    [JsonPropertyName("amount_vnd")]
    public double? AmountVnd { get; set; }

    /// <summary>Absolute official source HTTP/HTTPS URL.</summary>
    [JsonPropertyName("source_url")]
    public string SourceUrl { get; set; } = string.Empty;

    /// <summary>ISO-8601 timestamp when the record was last synchronized.</summary>
    [JsonPropertyName("synced_at")]
    public string SyncedAt { get; set; } = string.Empty;

    /// <summary>Entity match confidence (see <see cref="BusinessRiskMatchConfidence"/>).</summary>
    [JsonPropertyName("match_confidence")]
    public string MatchConfidence { get; set; } = string.Empty;

    /// <summary>Whether the signal is currently active.</summary>
    [JsonPropertyName("is_active")]
    public bool IsActive { get; set; }
}

/// <summary>
/// Registered Vietnamese business line / VSIC industry entry.
/// </summary>
public sealed class BusinessIndustryItem
{
    /// <summary>VSIC industry code.</summary>
    [JsonPropertyName("code")]
    public string Code { get; set; } = string.Empty;

    /// <summary>Registered industry description.</summary>
    [JsonPropertyName("name")]
    public string Name { get; set; } = string.Empty;
}

/// <summary>
/// Taxpayer registration profile returned inside <see cref="CheckBusinessRiskResponse"/>.
/// </summary>
public sealed class BusinessEntityProfile
{
    /// <summary>Entity classification (see <see cref="BusinessEntityKind"/>).</summary>
    [JsonPropertyName("entity_kind")]
    public string EntityKind { get; set; } = string.Empty;

    /// <summary>Official registered name, or <see langword="null"/> if not found.</summary>
    [JsonPropertyName("official_name")]
    public string? OfficialName { get; set; }

    /// <summary>Official registered address, or <see langword="null"/> if unavailable.</summary>
    [JsonPropertyName("official_address")]
    public string? OfficialAddress { get; set; }

    /// <summary>Managing tax department, or <see langword="null"/> if unavailable.</summary>
    [JsonPropertyName("tax_department")]
    public string? TaxDepartment { get; set; }

    /// <summary>Taxpayer status code (see <see cref="Dos.Law.TaxStatusCode"/>).</summary>
    [JsonPropertyName("tax_status_code")]
    public string TaxStatusCode { get; set; } = string.Empty;

    /// <summary>Verbatim status description from the registry, if available.</summary>
    [JsonPropertyName("tax_status_verbatim")]
    public string? TaxStatusVerbatim { get; set; }

    /// <summary>Primary registered industry, if available.</summary>
    [JsonPropertyName("primary_industry")]
    public BusinessIndustryItem? PrimaryIndustry { get; set; }

    /// <summary>Registered business industries.</summary>
    [JsonPropertyName("industries")]
    public IReadOnlyList<BusinessIndustryItem> Industries { get; set; } = Array.Empty<BusinessIndustryItem>();

    /// <summary>Upstream lookup provider (see <see cref="TaxpayerLookupProvider"/>).</summary>
    [JsonPropertyName("provider")]
    public string Provider { get; set; } = string.Empty;

    /// <summary>True when returned from a degraded fallback or cache snapshot.</summary>
    [JsonPropertyName("degraded")]
    public bool Degraded { get; set; }

    /// <summary>ISO-8601 timestamp when the taxpayer profile was fetched.</summary>
    [JsonPropertyName("fetched_at")]
    public string FetchedAt { get; set; } = string.Empty;
}

/// <summary>
/// 1-click official Vietnamese government portal deep links for direct human verification.
/// </summary>
public sealed class OfficialDeepLinks
{
    /// <summary>GDT taxpayer lookup portal (<c>tracuunnt.gdt.gov.vn</c>).</summary>
    [JsonPropertyName("gdt_taxpayer_lookup")]
    public string GdtTaxpayerLookup { get; set; } = string.Empty;

    /// <summary>GDT invoice risk lookup portal (<c>tracuuhoadon.gdt.gov.vn</c>).</summary>
    [JsonPropertyName("gdt_invoice_risk_lookup")]
    public string GdtInvoiceRiskLookup { get; set; } = string.Empty;

    /// <summary>GDT public disclosure portal (<c>congkhaithongtin.gdt.gov.vn</c>).</summary>
    [JsonPropertyName("gdt_public_disclosure")]
    public string GdtPublicDisclosure { get; set; } = string.Empty;

    /// <summary>MOJ secured transactions portal (<c>dktructuyen.moj.gov.vn</c>).</summary>
    [JsonPropertyName("moj_secured_transactions")]
    public string MojSecuredTransactions { get; set; } = string.Empty;

    /// <summary>MOF procurement violators portal (<c>muasamcong.mof.gov.vn</c>).</summary>
    [JsonPropertyName("procurement_violators")]
    public string ProcurementViolators { get; set; } = string.Empty;

    /// <summary>Supreme People's Court judgments portal (<c>congbobanan.toaan.gov.vn</c>).</summary>
    [JsonPropertyName("court_judgments_search")]
    public string CourtJudgmentsSearch { get; set; } = string.Empty;
}

/// <summary>
/// Request payload for <c>POST /risk/lookup</c> and MCP <c>check_business_risk</c>.
/// </summary>
public sealed class CheckBusinessRiskRequest
{
    /// <summary>Vietnamese tax code (10-digit enterprise, 10-3 branch, or 12-digit CCCD HKD).</summary>
    [JsonPropertyName("tax_code")]
    public string TaxCode { get; set; } = string.Empty;

    /// <summary>Optional flag to include registered VSIC business industries.</summary>
    [JsonPropertyName("include_industries")]
    public bool? IncludeIndustries { get; set; }

    /// <summary>Optional flag to include normalized name/address fuzzy candidate notices.</summary>
    [JsonPropertyName("include_fuzzy_matches")]
    public bool? IncludeFuzzyMatches { get; set; }

    /// <summary>Optional flag to bypass short-term cache and refresh upstream taxpayer status.</summary>
    [JsonPropertyName("force_refresh")]
    public bool? ForceRefresh { get; set; }
}

/// <summary>
/// Response from <c>POST /risk/lookup</c> and MCP <c>check_business_risk</c>.
/// </summary>
public sealed class CheckBusinessRiskResponse
{
    /// <summary>Evaluated Vietnamese tax code.</summary>
    [JsonPropertyName("tax_code")]
    public string TaxCode { get; set; } = string.Empty;

    /// <summary>ISO-8601 timestamp when the risk evaluation occurred.</summary>
    [JsonPropertyName("evaluated_at")]
    public string EvaluatedAt { get; set; } = string.Empty;

    /// <summary>Official taxpayer registration profile.</summary>
    [JsonPropertyName("entity_profile")]
    public BusinessEntityProfile EntityProfile { get; set; } = new();

    /// <summary>Overall risk status classification (see <see cref="BusinessRiskOverallStatus"/>).</summary>
    [JsonPropertyName("overall_status")]
    public string OverallStatus { get; set; } = string.Empty;

    /// <summary>Active confirmed adverse risk signals matched by exact MST or org code.</summary>
    [JsonPropertyName("confirmed_signals")]
    public IReadOnlyList<RiskEvidenceSignal> ConfirmedSignals { get; set; } = Array.Empty<RiskEvidenceSignal>();

    /// <summary>Optional upcoming adverse notices effective after <see cref="EvaluatedAt"/>.</summary>
    [JsonPropertyName("upcoming_notices")]
    public IReadOnlyList<RiskEvidenceSignal>? UpcomingNotices { get; set; }

    /// <summary>Unverified normalized name/address fuzzy candidate notices.</summary>
    [JsonPropertyName("fuzzy_candidates")]
    public IReadOnlyList<RiskEvidenceSignal> FuzzyCandidates { get; set; } = Array.Empty<RiskEvidenceSignal>();

    /// <summary>1-click official verification portal deep links.</summary>
    [JsonPropertyName("official_deep_links")]
    public OfficialDeepLinks OfficialDeepLinks { get; set; } = new();

    /// <summary>Mandatory coverage and verification disclaimers.</summary>
    [JsonPropertyName("coverage_disclaimers")]
    public IReadOnlyList<string> CoverageDisclaimers { get; set; } = Array.Empty<string>();
}

/// <summary>
/// Request payload for <c>POST /risk/invoice-check</c> and MCP <c>check_invoice_vendor_risk</c>.
/// </summary>
public sealed class CheckInvoiceVendorRiskRequest
{
    /// <summary>Seller Vietnamese tax code (10-digit enterprise, 10-3 branch, or 12-digit CCCD HKD).</summary>
    [JsonPropertyName("tax_code")]
    public string TaxCode { get; set; } = string.Empty;

    /// <summary>Invoice issue date (<c>YYYY-MM-DD</c>).</summary>
    [JsonPropertyName("invoice_date")]
    public string InvoiceDate { get; set; } = string.Empty;

    /// <summary>Optional invoice total amount in VND (non-negative).</summary>
    [JsonPropertyName("invoice_amount_vnd")]
    public double? InvoiceAmountVnd { get; set; }

    /// <summary>Optional cumulative same-day purchase total from the same seller in VND (non-negative).</summary>
    [JsonPropertyName("same_day_total_vnd")]
    public double? SameDayTotalVnd { get; set; }

    /// <summary>Optional Vietnamese e-invoice type (see <see cref="Dos.Law.InvoiceType"/>).</summary>
    [JsonPropertyName("invoice_type")]
    public string? InvoiceType { get; set; }
}

/// <summary>
/// Applicable statutory cashless payment threshold regime for an invoice date.
/// </summary>
public sealed class ApplicableInvoiceRegime
{
    /// <summary>Human-readable statutory regime label.</summary>
    [JsonPropertyName("regime_label")]
    public string RegimeLabel { get; set; } = string.Empty;

    /// <summary>True when backed by a Gate 4 human-approved statutory compliance rule.</summary>
    [JsonPropertyName("gate4_approved")]
    public bool Gate4Approved { get; set; }

    /// <summary>Cashless payment threshold in VND, or <see langword="null"/> when not Gate 4 approved.</summary>
    [JsonPropertyName("cashless_threshold_vnd")]
    public double? CashlessThresholdVnd { get; set; }

    /// <summary>Cashless proof requirement (see <see cref="CashlessProofRequirement"/>), or <see langword="null"/> when not Gate 4 approved.</summary>
    [JsonPropertyName("cashless_proof_required")]
    public string? CashlessProofRequired { get; set; }
}

/// <summary>
/// Grounded statutory citation supporting an invoice vendor risk assessment.
/// </summary>
public sealed class StatutoryCitationItem
{
    /// <summary>Canonical ELI/AKN Legal node URI.</summary>
    [JsonPropertyName("node_uri")]
    public string NodeUri { get; set; } = string.Empty;

    /// <summary>Official legal document number.</summary>
    [JsonPropertyName("doc_number")]
    public string DocNumber { get; set; } = string.Empty;

    /// <summary>Article or clause heading.</summary>
    [JsonPropertyName("heading")]
    public string Heading { get; set; } = string.Empty;
}

/// <summary>
/// Explanatory dossier checklist item for tax inspection defense.
/// </summary>
public sealed class ExplanatoryDossierChecklistItem
{
    /// <summary>Machine-readable checklist item code.</summary>
    [JsonPropertyName("item_code")]
    public string ItemCode { get; set; } = string.Empty;

    /// <summary>Vietnamese display title of the checklist item.</summary>
    [JsonPropertyName("title_vi")]
    public string TitleVi { get; set; } = string.Empty;

    /// <summary>Requirement level (see <see cref="ChecklistRequiredLevel"/>).</summary>
    [JsonPropertyName("required_level")]
    public string RequiredLevel { get; set; } = string.Empty;

    /// <summary>Vietnamese practitioner guidance notes.</summary>
    [JsonPropertyName("notes_vi")]
    public string NotesVi { get; set; } = string.Empty;
}

/// <summary>
/// Response from <c>POST /risk/invoice-check</c> and MCP <c>check_invoice_vendor_risk</c>.
/// </summary>
public sealed class CheckInvoiceVendorRiskResponse
{
    /// <summary>Evaluated seller Vietnamese tax code.</summary>
    [JsonPropertyName("tax_code")]
    public string TaxCode { get; set; } = string.Empty;

    /// <summary>Evaluated invoice issue date (<c>YYYY-MM-DD</c>).</summary>
    [JsonPropertyName("invoice_date")]
    public string InvoiceDate { get; set; } = string.Empty;

    /// <summary>Temporal risk verdict (see <see cref="InvoiceTemporalVerdict"/>).</summary>
    [JsonPropertyName("temporal_verdict")]
    public string TemporalVerdict { get; set; } = string.Empty;

    /// <summary>Applicable statutory cashless threshold regime, or <see langword="null"/> when unavailable/unapproved.</summary>
    [JsonPropertyName("applicable_regime")]
    public ApplicableInvoiceRegime? ApplicableRegime { get; set; }

    /// <summary>Earliest subsequent adverse tax notice date (<c>YYYY-MM-DD</c>) strictly after <see cref="InvoiceDate"/>, if any.</summary>
    [JsonPropertyName("earliest_subsequent_adverse_notice_date")]
    public string? EarliestSubsequentAdverseNoticeDate { get; set; }

    /// <summary>Exact-MST adverse tax notices covering or following <see cref="InvoiceDate"/>.</summary>
    [JsonPropertyName("triggering_notices")]
    public IReadOnlyList<RiskEvidenceSignal> TriggeringNotices { get; set; } = Array.Empty<RiskEvidenceSignal>();

    /// <summary>Grounded statutory citations backing the assessment.</summary>
    [JsonPropertyName("statutory_citations")]
    public IReadOnlyList<StatutoryCitationItem> StatutoryCitations { get; set; } = Array.Empty<StatutoryCitationItem>();

    /// <summary>Explanatory dossier checklist items (empty when not Gate 4 approved).</summary>
    [JsonPropertyName("explanatory_dossier_checklist")]
    public IReadOnlyList<ExplanatoryDossierChecklistItem> ExplanatoryDossierChecklist { get; set; } =
        Array.Empty<ExplanatoryDossierChecklistItem>();

    /// <summary>Non-fatal warnings (e.g., <c>EXECUTION_GATE_BLOCKED</c>, <c>OUT_OF_MODERN_EINVOICE_WINDOW</c>).</summary>
    [JsonPropertyName("warnings")]
    public IReadOnlyList<string> Warnings { get; set; } = Array.Empty<string>();

    /// <summary>Full current Business Risk summary for the seller.</summary>
    [JsonPropertyName("business_risk_summary")]
    public CheckBusinessRiskResponse BusinessRiskSummary { get; set; } = new();
}

/// <summary>
/// Single watched MST entry in the tenant's Business Risk watchlist.
/// </summary>
public sealed class MstWatchlistItem
{
    /// <summary>Watchlist item UUID.</summary>
    [JsonPropertyName("item_id")]
    public string ItemId { get; set; } = string.Empty;

    /// <summary>Parent Legal Watch subscription UUID.</summary>
    [JsonPropertyName("subscription_id")]
    public string SubscriptionId { get; set; } = string.Empty;

    /// <summary>Watched Vietnamese tax code.</summary>
    [JsonPropertyName("tax_code")]
    public string TaxCode { get; set; } = string.Empty;

    /// <summary>Optional caller-supplied display label.</summary>
    [JsonPropertyName("label")]
    public string? Label { get; set; }

    /// <summary>Most recently observed taxpayer status code, if swept.</summary>
    [JsonPropertyName("last_tax_status_code")]
    public string? LastTaxStatusCode { get; set; }

    /// <summary>Most recently observed count of active adverse risk signals.</summary>
    [JsonPropertyName("last_active_risk_count")]
    public int LastActiveRiskCount { get; set; }

    /// <summary>Digest of the last risk evaluation, if swept.</summary>
    [JsonPropertyName("last_risk_digest")]
    public string? LastRiskDigest { get; set; }

    /// <summary>ISO-8601 timestamp of the last sweep check, if any.</summary>
    [JsonPropertyName("last_checked_at")]
    public string? LastCheckedAt { get; set; }

    /// <summary>ISO-8601 creation timestamp.</summary>
    [JsonPropertyName("created_at")]
    public string CreatedAt { get; set; } = string.Empty;

    /// <summary>ISO-8601 last-updated timestamp.</summary>
    [JsonPropertyName("updated_at")]
    public string UpdatedAt { get; set; } = string.Empty;
}

/// <summary>
/// Query parameters for <c>GET /risk/watchlist</c>.
/// </summary>
public sealed class ListMstWatchlistQuery
{
    /// <summary>Optional maximum number of items to return (1..500).</summary>
    [JsonPropertyName("limit")]
    public int? Limit { get; set; }

    /// <summary>Optional pagination offset (0..10000).</summary>
    [JsonPropertyName("offset")]
    public int? Offset { get; set; }
}

/// <summary>
/// Response from <c>GET /risk/watchlist</c>.
/// </summary>
public sealed class ListMstWatchlistResponse
{
    /// <summary>Active MST watchlist subscription UUID, or <see langword="null"/> if none exists yet.</summary>
    [JsonPropertyName("subscription_id")]
    public string? SubscriptionId { get; set; }

    /// <summary>Watched MST items on the current page.</summary>
    [JsonPropertyName("items")]
    public IReadOnlyList<MstWatchlistItem> Items { get; set; } = Array.Empty<MstWatchlistItem>();

    /// <summary>Total number of watched MST items.</summary>
    [JsonPropertyName("total")]
    public int Total { get; set; }

    /// <summary>Active MST watchlist plan (see <see cref="Dos.Law.WatchlistPlan"/>).</summary>
    [JsonPropertyName("watchlist_plan")]
    public string WatchlistPlan { get; set; } = string.Empty;

    /// <summary>Maximum allowed MSTs for the tenant's plan (5..500).</summary>
    [JsonPropertyName("watchlist_max_msts")]
    public int WatchlistMaxMsts { get; set; }

    /// <summary>Automated sweep cadence (see <see cref="WatchSweepCadence"/>).</summary>
    [JsonPropertyName("sweep_cadence")]
    public string SweepCadence { get; set; } = string.Empty;
}

/// <summary>
/// Single MST item to add to the tenant's Business Risk watchlist.
/// </summary>
public sealed class AddMstWatchlistItemInput
{
    /// <summary>Vietnamese tax code to watch (10-digit enterprise, 10-3 branch, or 12-digit CCCD HKD).</summary>
    [JsonPropertyName("tax_code")]
    public string TaxCode { get; set; } = string.Empty;

    /// <summary>Optional human-readable label (1..120 characters).</summary>
    [JsonPropertyName("label")]
    public string? Label { get; set; }
}

/// <summary>
/// Request payload for <c>POST /risk/watchlist</c>.
/// </summary>
public sealed class AddMstWatchlistRequest
{
    /// <summary>Optional target Legal Watch subscription UUID.</summary>
    [JsonPropertyName("subscription_id")]
    public string? SubscriptionId { get; set; }

    /// <summary>Non-empty batch of 1..500 MST items to add.</summary>
    [JsonPropertyName("items")]
    public IReadOnlyList<AddMstWatchlistItemInput> Items { get; set; } = Array.Empty<AddMstWatchlistItemInput>();
}

/// <summary>
/// Response from <c>POST /risk/watchlist</c>.
/// </summary>
public sealed class AddMstWatchlistResponse
{
    /// <summary>Subscription UUID owning the added watchlist items.</summary>
    [JsonPropertyName("subscription_id")]
    public string SubscriptionId { get; set; } = string.Empty;

    /// <summary>Newly added watchlist items.</summary>
    [JsonPropertyName("added")]
    public IReadOnlyList<MstWatchlistItem> Added { get; set; } = Array.Empty<MstWatchlistItem>();

    /// <summary>Tax codes skipped because they were already watched.</summary>
    [JsonPropertyName("skipped_duplicates")]
    public IReadOnlyList<string> SkippedDuplicates { get; set; } = Array.Empty<string>();

    /// <summary>Total number of MSTs currently watched after the operation.</summary>
    [JsonPropertyName("total_watched")]
    public int TotalWatched { get; set; }

    /// <summary>Maximum allowed MSTs for the tenant's plan (5..500).</summary>
    [JsonPropertyName("watchlist_max_msts")]
    public int WatchlistMaxMsts { get; set; }
}

/// <summary>
/// Response from <c>DELETE /risk/watchlist/{id}</c>.
/// </summary>
public sealed class DeleteMstWatchlistItemResponse
{
    /// <summary>True when the watchlist item was deleted.</summary>
    [JsonPropertyName("deleted")]
    public bool Deleted { get; set; }

    /// <summary>Deleted watchlist item UUID.</summary>
    [JsonPropertyName("item_id")]
    public string ItemId { get; set; } = string.Empty;

    /// <summary>Tax code that was removed from the watchlist.</summary>
    [JsonPropertyName("tax_code")]
    public string TaxCode { get; set; } = string.Empty;

    /// <summary>Remaining number of watched MSTs.</summary>
    [JsonPropertyName("total_watched")]
    public int TotalWatched { get; set; }
}

/// <summary>
/// Request payload for <c>POST /risk/corrections</c> (right-of-correction request).
/// </summary>
public sealed class CreateBusinessRiskCorrectionRequest
{
    /// <summary>Vietnamese tax code affected by the correction request.</summary>
    [JsonPropertyName("tax_code")]
    public string TaxCode { get; set; } = string.Empty;

    /// <summary>Optional target evidence record UUID being disputed or updated.</summary>
    [JsonPropertyName("target_record_id")]
    public string? TargetRecordId { get; set; }

    /// <summary>Optional official reinstatement or lifting notice number (1..128 characters).</summary>
    [JsonPropertyName("reinstatement_notice_number")]
    public string? ReinstatementNoticeNumber { get; set; }

    /// <summary>Required supporting evidence note (1..4000 characters).</summary>
    [JsonPropertyName("evidence_note")]
    public string EvidenceNote { get; set; } = string.Empty;
}

/// <summary>
/// Response from <c>POST /risk/corrections</c>.
/// </summary>
public sealed class CreateBusinessRiskCorrectionResponse
{
    /// <summary>Created correction request UUID.</summary>
    [JsonPropertyName("request_id")]
    public string RequestId { get; set; } = string.Empty;

    /// <summary>Associated Vietnamese tax code.</summary>
    [JsonPropertyName("tax_code")]
    public string TaxCode { get; set; } = string.Empty;

    /// <summary>Workflow status (see <see cref="BusinessRiskCorrectionStatus"/>).</summary>
    [JsonPropertyName("status")]
    public string Status { get; set; } = string.Empty;

    /// <summary>ISO-8601 creation timestamp.</summary>
    [JsonPropertyName("created_at")]
    public string CreatedAt { get; set; } = string.Empty;
}

/// <summary>
/// Statutory legal basis citation linked to a Supreme People's Court precedent (Án lệ).
/// </summary>
public sealed class CaseLawLegalBasis
{
    /// <summary>Legal basis record UUID.</summary>
    [JsonPropertyName("id")]
    public string Id { get; set; } = string.Empty;

    /// <summary>Verbatim statutory citation text from the precedent.</summary>
    [JsonPropertyName("citation_text")]
    public string CitationText { get; set; } = string.Empty;

    /// <summary>Optional linked Canonical document URI.</summary>
    [JsonPropertyName("doc_uri")]
    public string? DocUri { get; set; }

    /// <summary>Optional linked Canonical structural node URI.</summary>
    [JsonPropertyName("node_uri")]
    public string? NodeUri { get; set; }

    /// <summary>Optional title of the linked statutory document.</summary>
    [JsonPropertyName("linked_doc_title")]
    public string? LinkedDocTitle { get; set; }

    /// <summary>Zero-based display order of this citation within the precedent.</summary>
    [JsonPropertyName("ordinal")]
    public int Ordinal { get; set; }
}

/// <summary>
/// Summary view of an official Vietnam Supreme People's Court precedent (Án lệ TANDTC).
/// </summary>
public class CaseLawPrecedentSummary
{
    /// <summary>Precedent record UUID.</summary>
    [JsonPropertyName("id")]
    public string Id { get; set; } = string.Empty;

    /// <summary>Canonical lowercase kebab-case slug (1..160 ASCII characters).</summary>
    [JsonPropertyName("slug")]
    public string Slug { get; set; } = string.Empty;

    /// <summary>Official precedent number (e.g., <c>01/2016/AL</c>).</summary>
    [JsonPropertyName("precedent_number")]
    public string PrecedentNumber { get; set; } = string.Empty;

    /// <summary>Official precedent title.</summary>
    [JsonPropertyName("title")]
    public string Title { get; set; } = string.Empty;

    /// <summary>Optional promulgation decision number.</summary>
    [JsonPropertyName("decision_number")]
    public string? DecisionNumber { get; set; }

    /// <summary>Optional promulgation date (<c>YYYY-MM-DD</c>).</summary>
    [JsonPropertyName("promulgated_date")]
    public string? PromulgatedDate { get; set; }

    /// <summary>Optional effective date (<c>YYYY-MM-DD</c>).</summary>
    [JsonPropertyName("effective_date")]
    public string? EffectiveDate { get; set; }

    /// <summary>Precedent lifecycle status (see <see cref="CaseLawStatus"/>).</summary>
    [JsonPropertyName("status")]
    public string Status { get; set; } = string.Empty;

    /// <summary>Canonical legal domain slug (see <see cref="CaseLawDomain"/>).</summary>
    [JsonPropertyName("domain_slug")]
    public string DomainSlug { get; set; } = string.Empty;

    /// <summary>Core legal issue addressed by the precedent.</summary>
    [JsonPropertyName("legal_issue")]
    public string LegalIssue { get; set; } = string.Empty;

    /// <summary>Summary of the legal situation (Khái quát nội dung án lệ — Tình huống án lệ).</summary>
    [JsonPropertyName("situation_summary")]
    public string SituationSummary { get; set; } = string.Empty;

    /// <summary>Binding legal solution established by the precedent (Giải pháp pháp lý).</summary>
    [JsonPropertyName("legal_solution")]
    public string LegalSolution { get; set; } = string.Empty;

    /// <summary>Canonical official Supreme People's Court source URL (<c>https://anle.toaan.gov.vn/...</c>).</summary>
    [JsonPropertyName("source_url")]
    public string SourceUrl { get; set; } = string.Empty;

    /// <summary>ISO-8601 last updated timestamp.</summary>
    [JsonPropertyName("updated_at")]
    public string UpdatedAt { get; set; } = string.Empty;

    /// <summary>Total number of statutory legal bases cited by the precedent.</summary>
    [JsonPropertyName("legal_basis_count")]
    public int LegalBasisCount { get; set; }

    /// <summary>Number of cited legal bases resolved to a Canonical URI in DOS Legal Core.</summary>
    [JsonPropertyName("linked_legal_basis_count")]
    public int LinkedLegalBasisCount { get; set; }
}

/// <summary>
/// Full detail view of an official Supreme People's Court precedent (Án lệ) returned by
/// <c>GET /case-law/{slug}</c> and MCP <c>get_precedent</c>.
/// </summary>
public sealed class CaseLawPrecedentDetail : CaseLawPrecedentSummary
{
    /// <summary>Full verbatim text of the precedent.</summary>
    [JsonPropertyName("full_text")]
    public string FullText { get; set; } = string.Empty;

    /// <summary>Ordered statutory legal bases cited by this precedent.</summary>
    [JsonPropertyName("legal_bases")]
    public IReadOnlyList<CaseLawLegalBasis> LegalBases { get; set; } = Array.Empty<CaseLawLegalBasis>();
}

/// <summary>
/// Filter and pagination input for <c>GET /case-law</c> and MCP <c>search_precedents</c>.
/// </summary>
public sealed class CaseLawSearchInput
{
    /// <summary>Optional keyword query (trimmed, 1..300 characters).</summary>
    [JsonPropertyName("q")]
    public string? Q { get; set; }

    /// <summary>Optional legal domain filter (see <see cref="CaseLawDomain"/>).</summary>
    [JsonPropertyName("domain")]
    public string? Domain { get; set; }

    /// <summary>Optional lifecycle status filter (see <see cref="CaseLawStatus"/>).</summary>
    [JsonPropertyName("status")]
    public string? Status { get; set; }

    /// <summary>Optional promulgation year filter (2000..2100).</summary>
    [JsonPropertyName("year")]
    public int? Year { get; set; }

    /// <summary>Optional cited statutory Canonical document URI filter.</summary>
    [JsonPropertyName("doc_uri")]
    public string? DocUri { get; set; }

    /// <summary>Optional 1-based page number (1..200, default 1).</summary>
    [JsonPropertyName("page")]
    public int? Page { get; set; }

    /// <summary>Optional page size (1..50, default 20).</summary>
    [JsonPropertyName("limit")]
    public int? Limit { get; set; }
}

/// <summary>
/// Domain facet count bucket inside <see cref="CaseLawFacets"/>.
/// </summary>
public sealed class CaseLawDomainFacet
{
    /// <summary>Canonical legal domain slug (see <see cref="CaseLawDomain"/>).</summary>
    [JsonPropertyName("domain_slug")]
    public string DomainSlug { get; set; } = string.Empty;

    /// <summary>Number of matching precedents in this domain.</summary>
    [JsonPropertyName("count")]
    public int Count { get; set; }
}

/// <summary>
/// Status facet count bucket inside <see cref="CaseLawFacets"/>.
/// </summary>
public sealed class CaseLawStatusFacet
{
    /// <summary>Canonical lifecycle status (see <see cref="CaseLawStatus"/>).</summary>
    [JsonPropertyName("status")]
    public string Status { get; set; } = string.Empty;

    /// <summary>Number of matching precedents with this status.</summary>
    [JsonPropertyName("count")]
    public int Count { get; set; }
}

/// <summary>
/// Promulgation year facet count bucket inside <see cref="CaseLawFacets"/>.
/// </summary>
public sealed class CaseLawYearFacet
{
    /// <summary>Promulgation year (2000..2100).</summary>
    [JsonPropertyName("year")]
    public int Year { get; set; }

    /// <summary>Number of matching precedents promulgated in this year.</summary>
    [JsonPropertyName("count")]
    public int Count { get; set; }
}

/// <summary>
/// Aggregate facet counts returned by <c>GET /case-law</c> and MCP <c>search_precedents</c>.
/// </summary>
public sealed class CaseLawFacets
{
    /// <summary>Precedent counts grouped by legal domain.</summary>
    [JsonPropertyName("domains")]
    public IReadOnlyList<CaseLawDomainFacet> Domains { get; set; } = Array.Empty<CaseLawDomainFacet>();

    /// <summary>Precedent counts grouped by lifecycle status.</summary>
    [JsonPropertyName("statuses")]
    public IReadOnlyList<CaseLawStatusFacet> Statuses { get; set; } = Array.Empty<CaseLawStatusFacet>();

    /// <summary>Precedent counts grouped by promulgation year.</summary>
    [JsonPropertyName("years")]
    public IReadOnlyList<CaseLawYearFacet> Years { get; set; } = Array.Empty<CaseLawYearFacet>();
}

/// <summary>
/// Paginated response from <c>GET /case-law</c> and MCP <c>search_precedents</c>.
/// </summary>
public sealed class CaseLawSearchOutput
{
    /// <summary>Matching Supreme Court precedent summaries on the current page.</summary>
    [JsonPropertyName("items")]
    public IReadOnlyList<CaseLawPrecedentSummary> Items { get; set; } = Array.Empty<CaseLawPrecedentSummary>();

    /// <summary>Total number of matching precedents across all pages.</summary>
    [JsonPropertyName("total")]
    public int Total { get; set; }

    /// <summary>Current 1-based page number.</summary>
    [JsonPropertyName("page")]
    public int Page { get; set; }

    /// <summary>Page size applied to this response.</summary>
    [JsonPropertyName("limit")]
    public int Limit { get; set; }

    /// <summary>Aggregate facet counts for the active query.</summary>
    [JsonPropertyName("facets")]
    public CaseLawFacets Facets { get; set; } = new();
}

/// <summary>
/// Input payload for <c>GET /case-law/{slug}</c> and MCP <c>get_precedent</c>.
/// </summary>
public sealed class GetCaseLawPrecedentInput
{
    /// <summary>Canonical Supreme People's Court precedent slug (lowercase ASCII kebab-case, 1..160 chars).</summary>
    [JsonPropertyName("slug")]
    public string Slug { get; set; } = string.Empty;
}

/// <summary>
/// Filter and pagination input for <c>GET /templates</c> and MCP <c>search_templates</c>.
/// </summary>
public sealed class ListTemplatesRequest
{
    /// <summary>Optional keyword query (trimmed, 1..200 characters).</summary>
    [JsonPropertyName("q")]
    public string? Q { get; set; }

    /// <summary>Optional legal domain filter (trimmed, 1..160 characters).</summary>
    [JsonPropertyName("domain")]
    public string? Domain { get; set; }

    /// <summary>Optional template source filter (see <see cref="TemplateSourceFilter"/>).</summary>
    [JsonPropertyName("source_type")]
    public string? SourceType { get; set; }

    /// <summary>Optional effectiveness status filter (see <see cref="TemplateStatusFilter"/>).</summary>
    [JsonPropertyName("status")]
    public string? Status { get; set; }

    /// <summary>Optional point-in-time evaluation date (<c>YYYY-MM-DD</c>).</summary>
    [JsonPropertyName("as_of_date")]
    public string? AsOfDate { get; set; }

    /// <summary>Optional 1-based page number (1..1000).</summary>
    [JsonPropertyName("page")]
    public int? Page { get; set; }

    /// <summary>Optional page size (1..100).</summary>
    [JsonPropertyName("limit")]
    public int? Limit { get; set; }
}

/// <summary>
/// Input payload for <c>GET /templates/{id}</c> and MCP <c>get_template</c>.
/// </summary>
public sealed class GetTemplateRequest
{
    /// <summary>Canonical Official or Curated Legal Template identifier (<c>proc:...</c>, <c>app:...</c>, or <c>curated:...</c>).</summary>
    [JsonPropertyName("id")]
    public string Id { get; set; } = string.Empty;

    /// <summary>Optional point-in-time evaluation date (<c>YYYY-MM-DD</c>).</summary>
    [JsonPropertyName("as_of_date")]
    public string? AsOfDate { get; set; }
}

/// <summary>
/// Pagination metadata returned by <c>GET /templates</c> and MCP <c>search_templates</c>.
/// </summary>
public sealed class TemplatePagination
{
    /// <summary>Current 1-based page number.</summary>
    [JsonPropertyName("page")]
    public int Page { get; set; }

    /// <summary>Applied page size.</summary>
    [JsonPropertyName("limit")]
    public int Limit { get; set; }

    /// <summary>Total matching templates across all pages.</summary>
    [JsonPropertyName("total_items")]
    public int TotalItems { get; set; }

    /// <summary>Total number of pages available.</summary>
    [JsonPropertyName("total_pages")]
    public int TotalPages { get; set; }
}

/// <summary>
/// Applied filter state echoed by <c>GET /templates</c> and MCP <c>search_templates</c>.
/// </summary>
public sealed class TemplateFilters
{
    /// <summary>Applied keyword query, or <see langword="null"/>.</summary>
    [JsonPropertyName("q")]
    public string? Q { get; set; }

    /// <summary>Applied domain filter, or <see langword="null"/>.</summary>
    [JsonPropertyName("domain")]
    public string? Domain { get; set; }

    /// <summary>Applied source filter (see <see cref="TemplateSourceFilter"/>).</summary>
    [JsonPropertyName("source_type")]
    public string SourceType { get; set; } = string.Empty;

    /// <summary>Applied status filter (see <see cref="TemplateStatusFilter"/>).</summary>
    [JsonPropertyName("status")]
    public string Status { get; set; } = string.Empty;
}

/// <summary>
/// Aggregate template counts grouped by source type.
/// </summary>
public sealed class TemplateCountsBySource
{
    /// <summary>Total matching templates across all sources.</summary>
    [JsonPropertyName("all")]
    public int All { get; set; }

    /// <summary>Matching administrative procedure attachments.</summary>
    [JsonPropertyName("procedure")]
    public int Procedure { get; set; }

    /// <summary>Matching statutory appendices.</summary>
    [JsonPropertyName("appendix")]
    public int Appendix { get; set; }

    /// <summary>Optional matching curated contract templates.</summary>
    [JsonPropertyName("curated_contract")]
    public int? CuratedContract { get; set; }
}

/// <summary>
/// Curated statutory legal basis entry attached to a Curated Contract Template.
/// </summary>
public sealed class CuratedLegalBasis
{
    /// <summary>Optional Canonical document URI.</summary>
    [JsonPropertyName("doc_uri")]
    public string? DocUri { get; set; }

    /// <summary>Optional official document number.</summary>
    [JsonPropertyName("doc_number")]
    public string? DocNumber { get; set; }

    /// <summary>Optional official document title.</summary>
    [JsonPropertyName("doc_title")]
    public string? DocTitle { get; set; }

    /// <summary>Optional cited article or clause reference.</summary>
    [JsonPropertyName("article")]
    public string? Article { get; set; }

    /// <summary>Optional explanatory legal note.</summary>
    [JsonPropertyName("note")]
    public string? Note { get; set; }

    /// <summary>Optional point-in-time effectiveness status (see <see cref="TemplateEffectivenessStatus"/>).</summary>
    [JsonPropertyName("effectiveness_status")]
    public string? EffectivenessStatus { get; set; }
}

/// <summary>
/// Structured contract section inside a Curated Contract Template.
/// </summary>
public sealed class CuratedContractSection
{
    /// <summary>Section heading in Vietnamese.</summary>
    [JsonPropertyName("heading")]
    public string Heading { get; set; } = string.Empty;

    /// <summary>Optional English section heading for bilingual templates.</summary>
    [JsonPropertyName("heading_en")]
    public string? HeadingEn { get; set; }

    /// <summary>Ordered Vietnamese clause paragraphs in this section.</summary>
    [JsonPropertyName("clauses")]
    public IReadOnlyList<string> Clauses { get; set; } = Array.Empty<string>();

    /// <summary>Optional English clause paragraphs for bilingual templates.</summary>
    [JsonPropertyName("clauses_en")]
    public IReadOnlyList<string>? ClausesEn { get; set; }

    /// <summary>Optional section-level body text in Vietnamese.</summary>
    [JsonPropertyName("body")]
    public string? Body { get; set; }

    /// <summary>Optional section-level body text in English.</summary>
    [JsonPropertyName("body_en")]
    public string? BodyEn { get; set; }

    /// <summary>Optional statutory legal basis reference for this section.</summary>
    [JsonPropertyName("legal_basis")]
    public string? LegalBasis { get; set; }

    /// <summary>Optional 1-based display order.</summary>
    [JsonPropertyName("order")]
    public int? Order { get; set; }
}

/// <summary>
/// Binary OOXML (<c>.docx</c>) download payload returned by <c>GET /templates/{id}/docx</c>.
/// </summary>
/// <param name="Data">Raw binary <c>.docx</c> (PKZIP/OOXML) bytes.</param>
/// <param name="ContentType">Response <c>Content-Type</c> header value.</param>
/// <param name="ContentDisposition">Optional <c>Content-Disposition</c> header value.</param>
/// <param name="Filename">Optional filename parsed from <c>Content-Disposition</c>.</param>
/// <param name="RequestId">Optional <c>X-Request-Id</c> correlation header.</param>
public sealed record TemplateDocxDownload(
    byte[] Data,
    string ContentType,
    string? ContentDisposition,
    string? Filename,
    string? RequestId);

/// <summary>
/// Summary view of an Official Vietnamese Legal Template or Administrative Form.
/// </summary>
public class TemplateItem
{
    /// <summary>Canonical template identifier (<c>proc:...</c> or <c>app:...</c>).</summary>
    [JsonPropertyName("id")]
    public string Id { get; set; } = string.Empty;

    /// <summary>Official title of the form or template.</summary>
    [JsonPropertyName("title")]
    public string Title { get; set; } = string.Empty;

    /// <summary>Optional official form code (e.g., <c>Mẫu số 01/GTGT</c>).</summary>
    [JsonPropertyName("form_code")]
    public string? FormCode { get; set; }

    /// <summary>Template source type (see <see cref="TemplateSourceType"/>).</summary>
    [JsonPropertyName("source_type")]
    public string SourceType { get; set; } = string.Empty;

    /// <summary>Optional legal domain slug.</summary>
    [JsonPropertyName("domain")]
    public string? Domain { get; set; }

    /// <summary>Optional issuing authority.</summary>
    [JsonPropertyName("issuing_body")]
    public string? IssuingBody { get; set; }

    /// <summary>Optional Canonical document URI of the primary statutory legal basis.</summary>
    [JsonPropertyName("legal_basis_doc_uri")]
    public string? LegalBasisDocUri { get; set; }

    /// <summary>Optional official document number of the primary statutory legal basis.</summary>
    [JsonPropertyName("legal_basis_doc_number")]
    public string? LegalBasisDocNumber { get; set; }

    /// <summary>Point-in-time effectiveness status (see <see cref="TemplateEffectivenessStatus"/>).</summary>
    [JsonPropertyName("effectiveness_status")]
    public string EffectivenessStatus { get; set; } = string.Empty;

    /// <summary>Optional official government HTTPS download URL (<c>*.gov.vn</c>, <c>vbpl.vn</c>, or <c>quochoi.vn</c>).</summary>
    [JsonPropertyName("download_url")]
    public string? DownloadUrl { get; set; }

    /// <summary>Optional template file format (see <see cref="TemplateFileType"/>).</summary>
    [JsonPropertyName("file_type")]
    public string? FileType { get; set; }

    /// <summary>Optional Canonical node URI for reading the statutory appendix in-place.</summary>
    [JsonPropertyName("reader_node_uri")]
    public string? ReaderNodeUri { get; set; }

    /// <summary>Optional National Public Service Portal procedure code.</summary>
    [JsonPropertyName("procedure_code")]
    public string? ProcedureCode { get; set; }

    /// <summary>Optional procedure slug.</summary>
    [JsonPropertyName("procedure_slug")]
    public string? ProcedureSlug { get; set; }

    /// <summary>Optional administrative procedure display name.</summary>
    [JsonPropertyName("procedure_name")]
    public string? ProcedureName { get; set; }

    /// <summary>Optional ISO-8601 last updated timestamp.</summary>
    [JsonPropertyName("updated_at")]
    public string? UpdatedAt { get; set; }

    /// <summary>Optional template language code (see <see cref="TemplateLanguage"/>).</summary>
    [JsonPropertyName("language")]
    public string? Language { get; set; }

    /// <summary>Optional curated contract category slug (see <see cref="CuratedContractCategory"/>).</summary>
    [JsonPropertyName("category")]
    public string? Category { get; set; }

    /// <summary>Optional plain-language summary of the contract or form.</summary>
    [JsonPropertyName("summary")]
    public string? Summary { get; set; }

    /// <summary>Optional list of template fill-in placeholder tokens.</summary>
    [JsonPropertyName("placeholders")]
    public IReadOnlyList<string>? Placeholders { get; set; }

    /// <summary>Optional structured contract sections for curated templates.</summary>
    [JsonPropertyName("sections")]
    public IReadOnlyList<CuratedContractSection>? Sections { get; set; }

    /// <summary>Optional curated statutory legal bases with article/note metadata.</summary>
    [JsonPropertyName("curated_legal_bases")]
    public IReadOnlyList<CuratedLegalBasis>? CuratedLegalBases { get; set; }

    /// <summary>Optional practitioner compliance notes and warnings.</summary>
    [JsonPropertyName("compliance_notes")]
    public IReadOnlyList<string>? ComplianceNotes { get; set; }

    /// <summary>Optional Free-Read REST <c>.docx</c> export path (<c>/v1/law/templates/curated:&lt;slug&gt;/docx</c>).</summary>
    [JsonPropertyName("docx_download_path")]
    public string? DocxDownloadPath { get; set; }
}

/// <summary>
/// Paginated response from <c>GET /templates</c> and MCP <c>search_templates</c>.
/// </summary>
public sealed class TemplatesListResponse
{
    /// <summary>Matching Official Legal Templates on the current page.</summary>
    [JsonPropertyName("items")]
    public IReadOnlyList<TemplateItem> Items { get; set; } = Array.Empty<TemplateItem>();

    /// <summary>Pagination metadata.</summary>
    [JsonPropertyName("pagination")]
    public TemplatePagination Pagination { get; set; } = new();

    /// <summary>Point-in-time evaluation date (<c>YYYY-MM-DD</c>).</summary>
    [JsonPropertyName("as_of_date")]
    public string AsOfDate { get; set; } = string.Empty;

    /// <summary>Applied filter state.</summary>
    [JsonPropertyName("filters")]
    public TemplateFilters Filters { get; set; } = new();

    /// <summary>Optional aggregate template counts grouped by source type.</summary>
    [JsonPropertyName("counts_by_source")]
    public TemplateCountsBySource? CountsBySource { get; set; }

    /// <summary>Available legal domain slugs for filtering.</summary>
    [JsonPropertyName("available_domains")]
    public IReadOnlyList<string> AvailableDomains { get; set; } = Array.Empty<string>();
}

/// <summary>
/// Statutory legal basis citation linked to an Official Legal Template.
/// </summary>
public sealed class TemplateLegalBasis
{
    /// <summary>Optional Canonical document URI.</summary>
    [JsonPropertyName("doc_uri")]
    public string? DocUri { get; set; }

    /// <summary>Optional official document number.</summary>
    [JsonPropertyName("doc_number")]
    public string? DocNumber { get; set; }

    /// <summary>Optional official document title.</summary>
    [JsonPropertyName("doc_title")]
    public string? DocTitle { get; set; }

    /// <summary>Point-in-time effectiveness status (see <see cref="TemplateEffectivenessStatus"/>).</summary>
    [JsonPropertyName("effectiveness_status")]
    public string EffectivenessStatus { get; set; } = string.Empty;
}

/// <summary>
/// Full detail view of an Official Legal Template returned by <c>GET /templates/{id}</c> and MCP <c>get_template</c>.
/// </summary>
public sealed class TemplateDetail : TemplateItem
{
    /// <summary>Point-in-time evaluation date (<c>YYYY-MM-DD</c>).</summary>
    [JsonPropertyName("as_of_date")]
    public string AsOfDate { get; set; } = string.Empty;

    /// <summary>Optional original attachment file name.</summary>
    [JsonPropertyName("file_name")]
    public string? FileName { get; set; }

    /// <summary>Optional dossier component name within the procedure.</summary>
    [JsonPropertyName("component_name")]
    public string? ComponentName { get; set; }

    /// <summary>Optional plain-text preview excerpt of the template.</summary>
    [JsonPropertyName("preview_text")]
    public string? PreviewText { get; set; }

    /// <summary>Linked statutory legal bases with effectiveness statuses.</summary>
    [JsonPropertyName("legal_bases")]
    public IReadOnlyList<TemplateLegalBasis> LegalBases { get; set; } = Array.Empty<TemplateLegalBasis>();

    /// <summary>Optional official government source page URL.</summary>
    [JsonPropertyName("source_url")]
    public string? SourceUrl { get; set; }
}

/// <summary>
/// Summary view of a Vietnam HS nomenclature code (2/4/6/8 digits) with MFN and best FTA tariff highlights.
/// </summary>
public class HsCodeSummary
{
    /// <summary>Normalized 2-, 4-, 6-, or 8-digit ASCII HS code (e.g., <c>85171300</c>).</summary>
    [JsonPropertyName("code")]
    public string Code { get; set; } = string.Empty;

    /// <summary>Dot-formatted display HS code (e.g., <c>8517.13.00</c>).</summary>
    [JsonPropertyName("code_formatted")]
    public string CodeFormatted { get; set; } = string.Empty;

    /// <summary>2-digit HS chapter code (e.g., <c>85</c>).</summary>
    [JsonPropertyName("chapter")]
    public string Chapter { get; set; } = string.Empty;

    /// <summary>Nomenclature hierarchy level (<c>2</c>, <c>4</c>, <c>6</c>, or <c>8</c>).</summary>
    [JsonPropertyName("level")]
    public int Level { get; set; }

    /// <summary>Parent HS code in the nomenclature tree, or <see langword="null"/> for chapter-level entries.</summary>
    [JsonPropertyName("parent_code")]
    public string? ParentCode { get; set; }

    /// <summary>Official Vietnamese goods description.</summary>
    [JsonPropertyName("description_vi")]
    public string DescriptionVi { get; set; } = string.Empty;

    /// <summary>Optional English goods description.</summary>
    [JsonPropertyName("description_en")]
    public string? DescriptionEn { get; set; }

    /// <summary>Optional Vietnamese statistical unit of measure.</summary>
    [JsonPropertyName("unit_vi")]
    public string? UnitVi { get; set; }

    /// <summary>Optional English statistical unit of measure.</summary>
    [JsonPropertyName("unit_en")]
    public string? UnitEn { get; set; }

    /// <summary>Optional numeric MFN import tariff rate percentage.</summary>
    [JsonPropertyName("mfn_rate_pct")]
    public double? MfnRatePct { get; set; }

    /// <summary>Optional formatted MFN import tariff rate text.</summary>
    [JsonPropertyName("mfn_rate_text")]
    public string? MfnRateText { get; set; }

    /// <summary>Optional best preferential FTA regime code (see <see cref="HsTariffRegime"/>).</summary>
    [JsonPropertyName("best_fta_regime")]
    public string? BestFtaRegime { get; set; }

    /// <summary>Optional lowest preferential FTA rate percentage.</summary>
    [JsonPropertyName("best_fta_rate_pct")]
    public double? BestFtaRatePct { get; set; }

    /// <summary>Optional formatted best preferential FTA rate text.</summary>
    [JsonPropertyName("best_fta_rate_text")]
    public string? BestFtaRateText { get; set; }

    /// <summary>Optional Certificate of Origin form required for the best FTA rate (e.g., <c>EUR.1</c>).</summary>
    [JsonPropertyName("best_fta_co_form")]
    public string? BestFtaCoForm { get; set; }

    /// <summary>Optional Canonical document URI of the statutory decree/circular.</summary>
    [JsonPropertyName("source_doc_uri")]
    public string? SourceDocUri { get; set; }

    /// <summary>Optional strict <c>https://</c> official source URL.</summary>
    [JsonPropertyName("source_url")]
    public string? SourceUrl { get; set; }

    /// <summary>Two-element validity date range <c>[valid_from, valid_to]</c> where <c>valid_to</c> may be <see langword="null"/>.</summary>
    [JsonPropertyName("valid_range")]
    public IReadOnlyList<string?> ValidRange { get; set; } = Array.Empty<string?>();

    /// <summary>ISO-8601 last updated timestamp.</summary>
    [JsonPropertyName("updated_at")]
    public string UpdatedAt { get; set; } = string.Empty;
}

/// <summary>
/// Single statutory tariff rate row for an HS code under a specific regime (MFN, VAT, SCT, or preferential FTA).
/// </summary>
public sealed class HsTariffRate
{
    /// <summary>Unique UUID of the tariff rate record.</summary>
    [JsonPropertyName("id")]
    public string Id { get; set; } = string.Empty;

    /// <summary>Normalized 2-, 4-, 6-, or 8-digit HS code.</summary>
    [JsonPropertyName("hs_code")]
    public string HsCode { get; set; } = string.Empty;

    /// <summary>Tariff regime code (see <see cref="HsTariffRegime"/>).</summary>
    [JsonPropertyName("regime")]
    public string Regime { get; set; } = string.Empty;

    /// <summary>Numeric tariff rate percentage, or <see langword="null"/> for non-ad-valorem/specific rates.</summary>
    [JsonPropertyName("rate_pct")]
    public double? RatePct { get; set; }

    /// <summary>Human-readable tariff rate text (e.g., <c>0%</c>, <c>10%</c>, or specific duty text).</summary>
    [JsonPropertyName("rate_text")]
    public string RateText { get; set; } = string.Empty;

    /// <summary>Optional in-quota tariff rate percentage.</summary>
    [JsonPropertyName("in_quota_rate_pct")]
    public double? InQuotaRatePct { get; set; }

    /// <summary>Optional out-of-quota tariff rate percentage.</summary>
    [JsonPropertyName("out_quota_rate_pct")]
    public double? OutQuotaRatePct { get; set; }

    /// <summary>Optional Certificate of Origin form code (e.g., <c>Form D</c>, <c>EUR.1</c>).</summary>
    [JsonPropertyName("co_form")]
    public string? CoForm { get; set; }

    /// <summary>Optional Canonical document URI of the statutory legal basis.</summary>
    [JsonPropertyName("source_doc_uri")]
    public string? SourceDocUri { get; set; }

    /// <summary>Optional strict <c>https://</c> official source URL.</summary>
    [JsonPropertyName("source_url")]
    public string? SourceUrl { get; set; }

    /// <summary>Optional statutory notes or applicability conditions.</summary>
    [JsonPropertyName("notes")]
    public string? Notes { get; set; }

    /// <summary>Optional effective calendar year of the tariff schedule.</summary>
    [JsonPropertyName("effective_year")]
    public int? EffectiveYear { get; set; }

    /// <summary>Optional flag indicating whether this row is an overlay/amendment rate.</summary>
    [JsonPropertyName("is_overlay")]
    public bool? IsOverlay { get; set; }

    /// <summary>Two-element validity date range <c>[valid_from, valid_to]</c>.</summary>
    [JsonPropertyName("valid_range")]
    public IReadOnlyList<string?> ValidRange { get; set; } = Array.Empty<string?>();

    /// <summary>ISO-8601 last updated timestamp.</summary>
    [JsonPropertyName("updated_at")]
    public string UpdatedAt { get; set; } = string.Empty;
}

/// <summary>
/// Single ancestor node in an HS nomenclature breadcrumb path.
/// </summary>
public sealed class HsCodeBreadcrumbItem
{
    /// <summary>Normalized 2-, 4-, 6-, or 8-digit HS code.</summary>
    [JsonPropertyName("code")]
    public string Code { get; set; } = string.Empty;

    /// <summary>Dot-formatted display HS code.</summary>
    [JsonPropertyName("code_formatted")]
    public string CodeFormatted { get; set; } = string.Empty;

    /// <summary>Hierarchy level (<c>2</c>, <c>4</c>, <c>6</c>, or <c>8</c>).</summary>
    [JsonPropertyName("level")]
    public int Level { get; set; }

    /// <summary>Vietnamese goods description.</summary>
    [JsonPropertyName("description_vi")]
    public string DescriptionVi { get; set; } = string.Empty;

    /// <summary>Optional English goods description.</summary>
    [JsonPropertyName("description_en")]
    public string? DescriptionEn { get; set; }
}

/// <summary>
/// Full detail view of a Vietnam HS code returned by <c>GET /hs-codes/{code}</c> and MCP <c>get_hs_tariff</c>.
/// </summary>
public sealed class HsCodeDetail : HsCodeSummary
{
    /// <summary>Optional point-in-time evaluation date (<c>YYYY-MM-DD</c>).</summary>
    [JsonPropertyName("as_of")]
    public string? AsOf { get; set; }

    /// <summary>Ordered ancestor breadcrumb items from chapter to immediate parent.</summary>
    [JsonPropertyName("breadcrumb")]
    public IReadOnlyList<HsCodeBreadcrumbItem> Breadcrumb { get; set; } = Array.Empty<HsCodeBreadcrumbItem>();

    /// <summary>Direct child HS code summaries under this heading or subheading.</summary>
    [JsonPropertyName("children")]
    public IReadOnlyList<HsCodeSummary> Children { get; set; } = Array.Empty<HsCodeSummary>();

    /// <summary>Applicable statutory tariff rates across MFN, VAT, SCT, and preferential FTA regimes.</summary>
    [JsonPropertyName("rates")]
    public IReadOnlyList<HsTariffRate> Rates { get; set; } = Array.Empty<HsTariffRate>();

    /// <summary>Optional lowest preferential FTA tariff rate record.</summary>
    [JsonPropertyName("best_preferential_rate")]
    public HsTariffRate? BestPreferentialRate { get; set; }
}

/// <summary>
/// Query parameters for <c>GET /hs-codes</c>.
/// </summary>
public sealed class HsCodeSearchQuery
{
    /// <summary>Optional keyword or partial HS code search query (1..200 characters after trimming).</summary>
    [JsonPropertyName("q")]
    public string? Q { get; set; }

    /// <summary>Optional 2-digit HS chapter filter (<c>^[0-9]{2}$</c>).</summary>
    [JsonPropertyName("chapter")]
    public string? Chapter { get; set; }

    /// <summary>Optional hierarchy level filter (<c>2</c>, <c>4</c>, <c>6</c>, or <c>8</c>).</summary>
    [JsonPropertyName("level")]
    public int? Level { get; set; }

    /// <summary>Optional tariff regime filter (one of the 21 <see cref="LawConstants.HsTariffRegimes"/>).</summary>
    [JsonPropertyName("regime")]
    public string? Regime { get; set; }

    /// <summary>Optional point-in-time evaluation date (<c>YYYY-MM-DD</c>).</summary>
    [JsonPropertyName("as_of")]
    public string? AsOf { get; set; }

    /// <summary>Optional 1-based page number (1..200).</summary>
    [JsonPropertyName("page")]
    public int? Page { get; set; }

    /// <summary>Optional page size (1..50).</summary>
    [JsonPropertyName("limit")]
    public int? Limit { get; set; }
}

/// <summary>
/// Paginated response from <c>GET /hs-codes</c> and MCP <c>search_hs_codes</c>.
/// </summary>
public sealed class HsCodeSearchResponse
{
    /// <summary>Matching HS code summaries on the current page.</summary>
    [JsonPropertyName("items")]
    public IReadOnlyList<HsCodeSummary> Items { get; set; } = Array.Empty<HsCodeSummary>();

    /// <summary>Total matching HS codes across all pages.</summary>
    [JsonPropertyName("total")]
    public int Total { get; set; }

    /// <summary>Current 1-based page number.</summary>
    [JsonPropertyName("page")]
    public int Page { get; set; }

    /// <summary>Applied page size.</summary>
    [JsonPropertyName("limit")]
    public int Limit { get; set; }

    /// <summary>Point-in-time evaluation date (<c>YYYY-MM-DD</c>), or <see langword="null"/>.</summary>
    [JsonPropertyName("as_of")]
    public string? AsOf { get; set; }
}

/// <summary>
/// Request payload for <c>POST /hs-codes/calculate</c> deterministic Vietnam import duty, SCT, and VAT estimation.
/// </summary>
public sealed class HsTariffCalculateRequest
{
    /// <summary>HS code (2, 4, 6, or 8 digits; dots and ASCII spaces are normalized).</summary>
    [JsonPropertyName("hs_code")]
    public string HsCode { get; set; } = string.Empty;

    /// <summary>CIF customs valuation amount (strictly &gt; 0 and &lt;= 1e15).</summary>
    [JsonPropertyName("cif_value")]
    public double CifValue { get; set; }

    /// <summary>Optional CIF currency (<c>VND</c> or <c>USD</c>, default <c>VND</c>).</summary>
    [JsonPropertyName("currency")]
    public string? Currency { get; set; }

    /// <summary>VND per 1 USD exchange rate (required when <see cref="Currency"/> is <c>USD</c>; &gt; 0 and &lt;= 1e9).</summary>
    [JsonPropertyName("exchange_rate_vnd")]
    public double? ExchangeRateVnd { get; set; }

    /// <summary>Optional tariff regime (see <see cref="HsTariffRegime"/>, default <c>MFN</c>).</summary>
    [JsonPropertyName("regime")]
    public string? Regime { get; set; }

    /// <summary>Optional VAT rate percentage override (0..100).</summary>
    [JsonPropertyName("vat_rate_pct")]
    public double? VatRatePct { get; set; }

    /// <summary>Optional Special Consumption Tax (SCT) rate percentage override (0..500).</summary>
    [JsonPropertyName("sct_rate_pct")]
    public double? SctRatePct { get; set; }

    /// <summary>Optional point-in-time evaluation date (<c>YYYY-MM-DD</c>).</summary>
    [JsonPropertyName("as_of")]
    public string? AsOf { get; set; }
}

/// <summary>
/// Deterministic import duty, SCT, VAT, and landed cost estimate returned by <c>POST /hs-codes/calculate</c>.
/// </summary>
public sealed class HsTariffCalculateResponse
{
    /// <summary>Normalized 2-, 4-, 6-, or 8-digit HS code.</summary>
    [JsonPropertyName("hs_code")]
    public string HsCode { get; set; } = string.Empty;

    /// <summary>Dot-formatted display HS code.</summary>
    [JsonPropertyName("code_formatted")]
    public string CodeFormatted { get; set; } = string.Empty;

    /// <summary>Vietnamese goods description.</summary>
    [JsonPropertyName("description_vi")]
    public string DescriptionVi { get; set; } = string.Empty;

    /// <summary>Point-in-time evaluation date (<c>YYYY-MM-DD</c>).</summary>
    [JsonPropertyName("as_of")]
    public string AsOf { get; set; } = string.Empty;

    /// <summary>Applied tariff regime (see <see cref="HsTariffRegime"/>).</summary>
    [JsonPropertyName("regime")]
    public string Regime { get; set; } = string.Empty;

    /// <summary>Optional Certificate of Origin form code required for the applied regime.</summary>
    [JsonPropertyName("co_form")]
    public string? CoForm { get; set; }

    /// <summary>Input CIF valuation currency (<c>VND</c> or <c>USD</c>).</summary>
    [JsonPropertyName("currency")]
    public string Currency { get; set; } = string.Empty;

    /// <summary>Input CIF valuation amount in <see cref="Currency"/>.</summary>
    [JsonPropertyName("cif_value")]
    public double CifValue { get; set; }

    /// <summary>Applied VND/USD exchange rate, or <see langword="null"/> for VND inputs.</summary>
    [JsonPropertyName("exchange_rate_vnd")]
    public double? ExchangeRateVnd { get; set; }

    /// <summary>Normalized CIF customs value in VND.</summary>
    [JsonPropertyName("cif_value_vnd")]
    public double CifValueVnd { get; set; }

    /// <summary>Applied import duty rate percentage, or <see langword="null"/> if non-ad-valorem.</summary>
    [JsonPropertyName("import_duty_rate_pct")]
    public double? ImportDutyRatePct { get; set; }

    /// <summary>Formatted import duty rate text.</summary>
    [JsonPropertyName("import_duty_rate_text")]
    public string ImportDutyRateText { get; set; } = string.Empty;

    /// <summary>Calculated import duty amount in VND.</summary>
    [JsonPropertyName("import_duty_vnd")]
    public double ImportDutyVnd { get; set; }

    /// <summary>Applied Special Consumption Tax rate percentage, or <see langword="null"/>.</summary>
    [JsonPropertyName("sct_rate_pct")]
    public double? SctRatePct { get; set; }

    /// <summary>Calculated Special Consumption Tax amount in VND.</summary>
    [JsonPropertyName("sct_vnd")]
    public double SctVnd { get; set; }

    /// <summary>Applied VAT rate percentage, or <see langword="null"/>.</summary>
    [JsonPropertyName("vat_rate_pct")]
    public double? VatRatePct { get; set; }

    /// <summary>Formatted VAT rate text.</summary>
    [JsonPropertyName("vat_rate_text")]
    public string VatRateText { get; set; } = string.Empty;

    /// <summary>Calculated VAT amount in VND.</summary>
    [JsonPropertyName("vat_vnd")]
    public double VatVnd { get; set; }

    /// <summary>Total estimated import taxes (import duty + SCT + VAT) in VND.</summary>
    [JsonPropertyName("total_tax_vnd")]
    public double TotalTaxVnd { get; set; }

    /// <summary>Total estimated landed cost (CIF + total taxes) in VND.</summary>
    [JsonPropertyName("landed_cost_vnd")]
    public double LandedCostVnd { get; set; }

    /// <summary>Optional Canonical document URI of the statutory legal basis.</summary>
    [JsonPropertyName("source_doc_uri")]
    public string? SourceDocUri { get; set; }

    /// <summary>Optional calculation notes or statutory caveats.</summary>
    [JsonPropertyName("notes")]
    public string? Notes { get; set; }
}

/// <summary>
/// Input payload for the <c>search_hs_codes</c> MCP tool.
/// </summary>
public sealed class SearchHsCodesMcpInput
{
    /// <summary>Optional keyword or partial HS code search query (1..200 characters after trimming).</summary>
    [JsonPropertyName("q")]
    public string? Q { get; set; }

    /// <summary>Optional 2-digit HS chapter filter (<c>^[0-9]{2}$</c>).</summary>
    [JsonPropertyName("chapter")]
    public string? Chapter { get; set; }

    /// <summary>Optional hierarchy level filter (<c>2</c>, <c>4</c>, <c>6</c>, or <c>8</c>).</summary>
    [JsonPropertyName("level")]
    public int? Level { get; set; }

    /// <summary>Optional tariff regime filter (one of the 21 <see cref="LawConstants.HsTariffRegimes"/>).</summary>
    [JsonPropertyName("regime")]
    public string? Regime { get; set; }

    /// <summary>Optional point-in-time evaluation date (<c>YYYY-MM-DD</c>).</summary>
    [JsonPropertyName("as_of")]
    public string? AsOf { get; set; }

    /// <summary>Optional 1-based page number (1..200).</summary>
    [JsonPropertyName("page")]
    public int? Page { get; set; }

    /// <summary>Optional page size (1..50).</summary>
    [JsonPropertyName("limit")]
    public int? Limit { get; set; }
}

/// <summary>
/// Input payload for the <c>get_hs_tariff</c> MCP tool.
/// </summary>
public sealed class GetHsTariffMcpInput
{
    /// <summary>HS code (2, 4, 6, or 8 digits; dots and ASCII spaces are normalized).</summary>
    [JsonPropertyName("hs_code")]
    public string HsCode { get; set; } = string.Empty;

    /// <summary>Optional tariff regime filter (one of the 21 <see cref="LawConstants.HsTariffRegimes"/>).</summary>
    [JsonPropertyName("regime")]
    public string? Regime { get; set; }

    /// <summary>Optional point-in-time evaluation date (<c>YYYY-MM-DD</c>).</summary>
    [JsonPropertyName("as_of")]
    public string? AsOf { get; set; }

    /// <summary>Optional CIF customs valuation amount (&gt; 0 and &lt;= 1e15) to include a landed cost calculation.</summary>
    [JsonPropertyName("cif_value")]
    public double? CifValue { get; set; }

    /// <summary>Optional CIF currency (<c>VND</c> or <c>USD</c>).</summary>
    [JsonPropertyName("currency")]
    public string? Currency { get; set; }

    /// <summary>Optional VND/USD exchange rate (&gt; 0 and &lt;= 1e9; required when <see cref="Currency"/> is <c>USD</c> with <see cref="CifValue"/>).</summary>
    [JsonPropertyName("exchange_rate_vnd")]
    public double? ExchangeRateVnd { get; set; }

    /// <summary>Optional VAT rate percentage override (0..100).</summary>
    [JsonPropertyName("vat_rate_pct")]
    public double? VatRatePct { get; set; }

    /// <summary>Optional Special Consumption Tax (SCT) rate percentage override (0..500).</summary>
    [JsonPropertyName("sct_rate_pct")]
    public double? SctRatePct { get; set; }
}

/// <summary>
/// Named reference item inside an Administrative Procedure (TTHC) detail payload
/// (executing agency, category, subject type, or administrative result).
/// </summary>
public sealed class ProcedureNamedRef
{
    /// <summary>Optional upstream identifier.</summary>
    [JsonPropertyName("id")]
    public string? Id { get; set; }

    /// <summary>Optional upstream code.</summary>
    [JsonPropertyName("code")]
    public string? Code { get; set; }

    /// <summary>Display name.</summary>
    [JsonPropertyName("name")]
    public string Name { get; set; } = string.Empty;
}

/// <summary>
/// Fee or charge item associated with an Administrative Procedure execution method.
/// </summary>
public sealed class ProcedureFee
{
    /// <summary>Optional fee type label (e.g., <c>Lệ phí</c>, <c>Phí</c>).</summary>
    [JsonPropertyName("type")]
    public string? Type { get; set; }

    /// <summary>Optional numeric fee amount.</summary>
    [JsonPropertyName("value")]
    public double? Value { get; set; }

    /// <summary>Optional currency display name (e.g., <c>Đồng</c>).</summary>
    [JsonPropertyName("currency_name")]
    public string? CurrencyName { get; set; }

    /// <summary>Optional fee description or exemption note.</summary>
    [JsonPropertyName("description")]
    public string? Description { get; set; }
}

/// <summary>
/// Submission channel, processing time, and fee schedule for an Administrative Procedure.
/// </summary>
public sealed class ProcedureExecutionMethod
{
    /// <summary>Submission method (e.g., direct, online, public postal service).</summary>
    [JsonPropertyName("submission_method")]
    public string SubmissionMethod { get; set; } = string.Empty;

    /// <summary>Optional numeric processing duration.</summary>
    [JsonPropertyName("processing_time")]
    public double? ProcessingTime { get; set; }

    /// <summary>Optional processing time unit (e.g., <c>Ngày làm việc</c>).</summary>
    [JsonPropertyName("processing_time_unit")]
    public string? ProcessingTimeUnit { get; set; }

    /// <summary>Optional execution method description.</summary>
    [JsonPropertyName("description")]
    public string? Description { get; set; }

    /// <summary>Fees applicable to this execution method.</summary>
    [JsonPropertyName("fees")]
    public IReadOnlyList<ProcedureFee> Fees { get; set; } = Array.Empty<ProcedureFee>();
}

/// <summary>
/// Ordered procedural step inside an Administrative Procedure.
/// </summary>
public sealed class ProcedureExecutionStep
{
    /// <summary>Non-negative step order index.</summary>
    [JsonPropertyName("step_order")]
    public int StepOrder { get; set; }

    /// <summary>Optional step heading.</summary>
    [JsonPropertyName("name")]
    public string? Name { get; set; }

    /// <summary>Step instructions and details.</summary>
    [JsonPropertyName("description")]
    public string Description { get; set; } = string.Empty;
}

/// <summary>
/// Reference to a downloadable form or attachment inside a dossier component.
/// </summary>
public sealed class ProcedureProfileAttachmentRef
{
    /// <summary>Upstream DVCQG file identifier.</summary>
    [JsonPropertyName("id")]
    public string Id { get; set; } = string.Empty;

    /// <summary>Attachment file name.</summary>
    [JsonPropertyName("file_name")]
    public string FileName { get; set; } = string.Empty;
}

/// <summary>
/// Required or optional dossier component within an Administrative Procedure execution case.
/// </summary>
public sealed class ProcedureProfileComponent
{
    /// <summary>Optional upstream profile component identifier.</summary>
    [JsonPropertyName("profile_component_id")]
    public string? ProfileComponentId { get; set; }

    /// <summary>Optional component code.</summary>
    [JsonPropertyName("code")]
    public string? Code { get; set; }

    /// <summary>Component name or document description.</summary>
    [JsonPropertyName("name")]
    public string Name { get; set; } = string.Empty;

    /// <summary>Optional number of original copies required.</summary>
    [JsonPropertyName("original_qty")]
    public int? OriginalQty { get; set; }

    /// <summary>Optional number of photocopies required.</summary>
    [JsonPropertyName("copy_qty")]
    public int? CopyQty { get; set; }

    /// <summary>True when this dossier component is mandatory.</summary>
    [JsonPropertyName("required")]
    public bool Required { get; set; }

    /// <summary>Template/form attachment references associated with this component.</summary>
    [JsonPropertyName("attachments")]
    public IReadOnlyList<ProcedureProfileAttachmentRef> Attachments { get; set; } = Array.Empty<ProcedureProfileAttachmentRef>();
}

/// <summary>
/// Execution scenario grouping required dossier components for an Administrative Procedure.
/// </summary>
public sealed class ProcedureExecutionCase
{
    /// <summary>Scenario or case name.</summary>
    [JsonPropertyName("name")]
    public string Name { get; set; } = string.Empty;

    /// <summary>Dossier components required for this execution case.</summary>
    [JsonPropertyName("profile_components")]
    public IReadOnlyList<ProcedureProfileComponent> ProfileComponents { get; set; } = Array.Empty<ProcedureProfileComponent>();
}

/// <summary>
/// Official downloadable form or attachment belonging to an Administrative Procedure.
/// </summary>
public sealed class ProcedureAttachment
{
    /// <summary>Attachment record UUID.</summary>
    [JsonPropertyName("id")]
    public string Id { get; set; } = string.Empty;

    /// <summary>Upstream DVCQG file identifier.</summary>
    [JsonPropertyName("dvcqg_file_id")]
    public string DvcqgFileId { get; set; } = string.Empty;

    /// <summary>Official file name.</summary>
    [JsonPropertyName("file_name")]
    public string FileName { get; set; } = string.Empty;

    /// <summary>Optional dossier component name this attachment belongs to.</summary>
    [JsonPropertyName("component_name")]
    public string? ComponentName { get; set; }

    /// <summary>Optional execution case name this attachment belongs to.</summary>
    [JsonPropertyName("case_name")]
    public string? CaseName { get; set; }

    /// <summary>Optional storage URI for the attachment binary.</summary>
    [JsonPropertyName("storage_uri")]
    public string? StorageUri { get; set; }

    /// <summary>Optional MIME media type.</summary>
    [JsonPropertyName("mime_type")]
    public string? MimeType { get; set; }

    /// <summary>Optional file size in bytes.</summary>
    [JsonPropertyName("byte_size")]
    public long? ByteSize { get; set; }

    /// <summary>Non-negative display ordinal.</summary>
    [JsonPropertyName("ordinal")]
    public int Ordinal { get; set; }
}

/// <summary>
/// Statutory legal basis cited by an Administrative Procedure, enriched with live
/// point-in-time effectiveness and Legal-Basis Drift Alert metadata.
/// </summary>
public sealed class ProcedureLegalBasis
{
    /// <summary>Legal basis record UUID.</summary>
    [JsonPropertyName("id")]
    public string Id { get; set; } = string.Empty;

    /// <summary>Raw upstream legal basis code.</summary>
    [JsonPropertyName("raw_code")]
    public string RawCode { get; set; } = string.Empty;

    /// <summary>Cited statutory document number.</summary>
    [JsonPropertyName("doc_number")]
    public string DocNumber { get; set; } = string.Empty;

    /// <summary>Cited statutory document title or description.</summary>
    [JsonPropertyName("title")]
    public string Title { get; set; } = string.Empty;

    /// <summary>Non-negative display ordinal.</summary>
    [JsonPropertyName("ordinal")]
    public int Ordinal { get; set; }

    /// <summary>Optional linked Canonical Vietnamese Legal Document URI.</summary>
    [JsonPropertyName("doc_uri")]
    public string? DocUri { get; set; }

    /// <summary>Optional canonical title of the linked document in DOS Legal Core.</summary>
    [JsonPropertyName("linked_doc_title")]
    public string? LinkedDocTitle { get; set; }

    /// <summary>Optional point-in-time effectiveness status (see <see cref="EffectivenessStatus"/>).</summary>
    [JsonPropertyName("effectiveness_status")]
    public string? EffectivenessStatus { get; set; }

    /// <summary>True when the linked legal basis has been partially repealed.</summary>
    [JsonPropertyName("is_partially_repealed")]
    public bool IsPartiallyRepealed { get; set; }

    /// <summary>True when a Legal-Basis Drift Alert is active for this statutory citation.</summary>
    [JsonPropertyName("drift_alert")]
    public bool DriftAlert { get; set; }

    /// <summary>Optional drift alert severity (see <see cref="ProcedureDriftSeverity"/>).</summary>
    [JsonPropertyName("drift_severity")]
    public string? DriftSeverity { get; set; }

    /// <summary>Optional human-readable Vietnamese drift alert explanation.</summary>
    [JsonPropertyName("drift_message")]
    public string? DriftMessage { get; set; }
}

/// <summary>
/// Summary view of a Vietnamese Administrative Procedure (Thủ tục hành chính — TTHC).
/// </summary>
public class ProcedureSummary
{
    /// <summary>Procedure record UUID.</summary>
    [JsonPropertyName("id")]
    public string Id { get; set; } = string.Empty;

    /// <summary>Upstream National Public Service Portal (DVCQG) identifier.</summary>
    [JsonPropertyName("dvcqg_id")]
    public string DvcqgId { get; set; } = string.Empty;

    /// <summary>Official national procedure code (e.g., <c>1.002044</c>, <c>2.002043.H26</c>).</summary>
    [JsonPropertyName("procedure_code")]
    public string ProcedureCode { get; set; } = string.Empty;

    /// <summary>Canonical URL-safe procedure slug.</summary>
    [JsonPropertyName("slug")]
    public string Slug { get; set; } = string.Empty;

    /// <summary>Official Vietnamese procedure name.</summary>
    [JsonPropertyName("name")]
    public string Name { get; set; } = string.Empty;

    /// <summary>Formality classification.</summary>
    [JsonPropertyName("formality_type")]
    public string FormalityType { get; set; } = string.Empty;

    /// <summary>Publication lifecycle state.</summary>
    [JsonPropertyName("state")]
    public string State { get; set; } = string.Empty;

    /// <summary>Optional promulgation decision number.</summary>
    [JsonPropertyName("decision_number")]
    public string? DecisionNumber { get; set; }

    /// <summary>Optional promulgation decision date (<c>YYYY-MM-DD</c>).</summary>
    [JsonPropertyName("decision_date")]
    public string? DecisionDate { get; set; }

    /// <summary>Optional DVCQG publication date (<c>YYYY-MM-DD</c>).</summary>
    [JsonPropertyName("publication_date")]
    public string? PublicationDate { get; set; }

    /// <summary>Optional promulgating agency code (e.g., <c>G12</c>).</summary>
    [JsonPropertyName("promulgating_agency_code")]
    public string? PromulgatingAgencyCode { get; set; }

    /// <summary>Optional promulgating agency name.</summary>
    [JsonPropertyName("promulgating_agency_name")]
    public string? PromulgatingAgencyName { get; set; }

    /// <summary>Optional summary text of executing agencies.</summary>
    [JsonPropertyName("executing_agencies")]
    public string? ExecutingAgencies { get; set; }

    /// <summary>True when executed at ministry level.</summary>
    [JsonPropertyName("is_ministry")]
    public bool IsMinistry { get; set; }

    /// <summary>True when executed at provincial/municipal level.</summary>
    [JsonPropertyName("is_province")]
    public bool IsProvince { get; set; }

    /// <summary>True when executed at commune/ward level.</summary>
    [JsonPropertyName("is_ward")]
    public bool IsWard { get; set; }

    /// <summary>True when executed by another agency type.</summary>
    [JsonPropertyName("is_other_agency")]
    public bool IsOtherAgency { get; set; }

    /// <summary>True when available as a full-process online public service.</summary>
    [JsonPropertyName("is_full_process")]
    public bool IsFullProcess { get; set; }

    /// <summary>True when non-territorial (phi địa giới hành chính).</summary>
    [JsonPropertyName("is_non_territorial")]
    public bool IsNonTerritorial { get; set; }

    /// <summary>True when offline submission only.</summary>
    [JsonPropertyName("is_offline_only")]
    public bool IsOfflineOnly { get; set; }

    /// <summary>Domain/category names associated with this procedure.</summary>
    [JsonPropertyName("categories")]
    public IReadOnlyList<string> Categories { get; set; } = Array.Empty<string>();

    /// <summary>Canonical official DVCQG source URL (<c>https://dichvucong.gov.vn/...</c>).</summary>
    [JsonPropertyName("source_url")]
    public string SourceUrl { get; set; } = string.Empty;

    /// <summary>Optional ISO-8601 upstream source last-updated timestamp.</summary>
    [JsonPropertyName("source_updated_at")]
    public string? SourceUpdatedAt { get; set; }

    /// <summary>Total number of statutory legal bases cited by the procedure.</summary>
    [JsonPropertyName("legal_basis_count")]
    public int LegalBasisCount { get; set; }

    /// <summary>Number of cited legal bases resolved to Canonical URIs in DOS Legal Core.</summary>
    [JsonPropertyName("linked_legal_basis_count")]
    public int LinkedLegalBasisCount { get; set; }

    /// <summary>True when at least one linked statutory legal basis has an active drift alert.</summary>
    [JsonPropertyName("has_drift_alert")]
    public bool HasDriftAlert { get; set; }
}

/// <summary>
/// Full detail view of a Vietnamese Administrative Procedure (TTHC) returned by
/// <c>GET /procedures/{codeOrSlug}</c> and MCP <c>get_procedure</c>.
/// </summary>
public sealed class ProcedureDetail : ProcedureSummary
{
    /// <summary>Structured executing agency references.</summary>
    [JsonPropertyName("executing_agencies_details")]
    public IReadOnlyList<ProcedureNamedRef> ExecutingAgenciesDetails { get; set; } = Array.Empty<ProcedureNamedRef>();

    /// <summary>Structured category references.</summary>
    [JsonPropertyName("categories_details")]
    public IReadOnlyList<ProcedureNamedRef> CategoriesDetails { get; set; } = Array.Empty<ProcedureNamedRef>();

    /// <summary>Eligible applicant / subject type references.</summary>
    [JsonPropertyName("subject_types")]
    public IReadOnlyList<ProcedureNamedRef> SubjectTypes { get; set; } = Array.Empty<ProcedureNamedRef>();

    /// <summary>Expected administrative result references.</summary>
    [JsonPropertyName("results")]
    public IReadOnlyList<ProcedureNamedRef> Results { get; set; } = Array.Empty<ProcedureNamedRef>();

    /// <summary>Available submission methods, processing times, and fee schedules.</summary>
    [JsonPropertyName("execution_methods")]
    public IReadOnlyList<ProcedureExecutionMethod> ExecutionMethods { get; set; } = Array.Empty<ProcedureExecutionMethod>();

    /// <summary>Ordered execution steps.</summary>
    [JsonPropertyName("execution_steps")]
    public IReadOnlyList<ProcedureExecutionStep> ExecutionSteps { get; set; } = Array.Empty<ProcedureExecutionStep>();

    /// <summary>Execution scenarios with required dossier components.</summary>
    [JsonPropertyName("execution_cases")]
    public IReadOnlyList<ProcedureExecutionCase> ExecutionCases { get; set; } = Array.Empty<ProcedureExecutionCase>();

    /// <summary>Optional statutory requirements and conditions text.</summary>
    [JsonPropertyName("requirements_and_conditions")]
    public string? RequirementsAndConditions { get; set; }

    /// <summary>Cited statutory legal bases with live point-in-time drift alerts.</summary>
    [JsonPropertyName("legal_bases")]
    public IReadOnlyList<ProcedureLegalBasis> LegalBases { get; set; } = Array.Empty<ProcedureLegalBasis>();

    /// <summary>Official downloadable form attachments.</summary>
    [JsonPropertyName("attachments")]
    public IReadOnlyList<ProcedureAttachment> Attachments { get; set; } = Array.Empty<ProcedureAttachment>();

    /// <summary>Point-in-time evaluation date (<c>YYYY-MM-DD</c>) applied to legal-basis drift checks.</summary>
    [JsonPropertyName("as_of_date")]
    public string AsOfDate { get; set; } = string.Empty;

    /// <summary>Lowercase 64-hex SHA-256 content digest.</summary>
    [JsonPropertyName("content_sha256")]
    public string ContentSha256 { get; set; } = string.Empty;
}

/// <summary>
/// Query and filter parameters for <c>GET /procedures</c> and MCP <c>search_procedures</c>.
/// </summary>
public sealed class ProcedureSearchQuery
{
    /// <summary>Optional keyword query (trimmed, 1..200 characters).</summary>
    [JsonPropertyName("q")]
    public string? Q { get; set; }

    /// <summary>Optional execution level filter (<c>ministry</c>, <c>province</c>, or <c>ward</c>).</summary>
    [JsonPropertyName("level")]
    public string? Level { get; set; }

    /// <summary>Optional promulgating agency code filter (trimmed, 1..64 characters).</summary>
    [JsonPropertyName("agency_code")]
    public string? AgencyCode { get; set; }

    /// <summary>Optional category filter (trimmed, 1..200 characters).</summary>
    [JsonPropertyName("category")]
    public string? Category { get; set; }

    /// <summary>Optional full-process online public service filter.</summary>
    [JsonPropertyName("full_process")]
    public bool? FullProcess { get; set; }

    /// <summary>Optional 1-based page number (1..1000, default 1).</summary>
    [JsonPropertyName("page")]
    public int? Page { get; set; }

    /// <summary>Optional page size (1..50, default 20).</summary>
    [JsonPropertyName("page_size")]
    public int? PageSize { get; set; }
}

/// <summary>
/// Pagination metadata returned by <c>GET /procedures</c> and MCP <c>search_procedures</c>.
/// </summary>
public sealed class ProcedurePagination
{
    /// <summary>Current 1-based page number.</summary>
    [JsonPropertyName("page")]
    public int Page { get; set; }

    /// <summary>Applied page size.</summary>
    [JsonPropertyName("page_size")]
    public int PageSize { get; set; }

    /// <summary>Total number of matching procedures across all pages.</summary>
    [JsonPropertyName("total_items")]
    public int TotalItems { get; set; }

    /// <summary>Total number of pages.</summary>
    [JsonPropertyName("total_pages")]
    public int TotalPages { get; set; }
}

/// <summary>
/// Echoed active filter values returned by <c>GET /procedures</c> and MCP <c>search_procedures</c>.
/// </summary>
public sealed class ProcedureSearchFilters
{
    /// <summary>Active keyword query, or <see langword="null"/>.</summary>
    [JsonPropertyName("q")]
    public string? Q { get; set; }

    /// <summary>Active execution level filter, or <see langword="null"/>.</summary>
    [JsonPropertyName("level")]
    public string? Level { get; set; }

    /// <summary>Active promulgating agency code filter, or <see langword="null"/>.</summary>
    [JsonPropertyName("agency_code")]
    public string? AgencyCode { get; set; }

    /// <summary>Active category filter, or <see langword="null"/>.</summary>
    [JsonPropertyName("category")]
    public string? Category { get; set; }

    /// <summary>Active full-process filter, or <see langword="null"/>.</summary>
    [JsonPropertyName("full_process")]
    public bool? FullProcess { get; set; }
}

/// <summary>
/// Paginated response from <c>GET /procedures</c> and MCP <c>search_procedures</c>.
/// </summary>
public sealed class ProcedureSearchResponse
{
    /// <summary>Matching Administrative Procedure summaries on the current page.</summary>
    [JsonPropertyName("items")]
    public IReadOnlyList<ProcedureSummary> Items { get; set; } = Array.Empty<ProcedureSummary>();

    /// <summary>Pagination metadata.</summary>
    [JsonPropertyName("pagination")]
    public ProcedurePagination Pagination { get; set; } = new();

    /// <summary>Active filter echo.</summary>
    [JsonPropertyName("filters")]
    public ProcedureSearchFilters Filters { get; set; } = new();
}

/// <summary>
/// Input payload for <c>GET /procedures/{codeOrSlug}</c> and MCP <c>get_procedure</c>.
/// </summary>
public sealed class GetProcedureRequest
{
    /// <summary>Official procedure code (e.g., <c>1.002044</c>) or canonical slug.</summary>
    [JsonPropertyName("code_or_slug")]
    public string CodeOrSlug { get; set; } = string.Empty;

    /// <summary>Optional point-in-time evaluation date (<c>YYYY-MM-DD</c>) for legal-basis drift checks.</summary>
    [JsonPropertyName("as_of_date")]
    public string? AsOfDate { get; set; }
}
