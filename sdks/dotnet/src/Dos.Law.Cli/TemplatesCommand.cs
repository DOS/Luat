using System.Text;
using System.Text.Json;

namespace Dos.Law.Cli;

/// <summary>
/// Implements the <c>dos-law-check templates</c> subcommand (offline ID/URL validators, REST list/detail, and binary <c>.docx</c> export).
/// </summary>
public static class TemplatesCommand
{
    private static readonly byte[] PkZipMagic = [0x50, 0x4B, 0x03, 0x04];

    private static readonly HashSet<string> AllowedFlags = new(StringComparer.Ordinal)
    {
        "query",
        "id",
        "docx",
        "out",
        "force",
        "source-type",
        "status",
        "domain",
        "as-of",
        "page",
        "limit",
        "validate-id",
        "check-url",
        "base-url",
        "api-key",
        "api-key-env",
        "json",
    };

    private static readonly HashSet<string> BooleanFlags = new(StringComparer.Ordinal)
    {
        "force",
        "json",
    };

    private static readonly HashSet<string> ValidSourceFilters =
        LawConstants.TemplateSourceFilters.ToHashSet(StringComparer.Ordinal);

    private static readonly HashSet<string> ValidStatusFilters =
        LawConstants.TemplateStatusFilters.ToHashSet(StringComparer.Ordinal);

    /// <summary>Help text for <c>dos-law-check templates</c>.</summary>
    public static string HelpText => """
        dos-law-check templates — Search, inspect, export .docx, and offline-validate Vietnamese Official Legal & Curated Contract Templates

        Usage:
          dos-law-check templates [query] [--query TEXT] [--source-type all|curated_contract|procedure|appendix] [--status all|valid|amended|expired] [--domain TEXT] [--as-of YYYY-MM-DD] [--page N] [--limit N] [--base-url URL] [--api-key KEY] [--api-key-env VAR] [--json]
          dos-law-check templates --id <proc:...|app:...|curated:...> [--as-of YYYY-MM-DD] [--base-url URL] [--api-key KEY] [--api-key-env VAR] [--json]
          dos-law-check templates --docx <curated:slug> [--out PATH] [--force] [--base-url URL] [--api-key KEY] [--api-key-env VAR] [--json]
          dos-law-check templates --validate-id <id> [--json]
          dos-law-check templates --check-url <url> [--json]

        Offline Validators (zero network, no API key required):
          --validate-id <id>   Validate template ID (proc:..., app:..., curated:<slug>; exit 0 valid, 1 invalid)
          --check-url <url>    Verify HTTPS official Vietnamese gov URL (*.gov.vn, vbpl.vn, quochoi.vn; exit 0 safe, 1 rejected)

        Security:
          --base-url enforces https:// or loopback http://127.0.0.1 / http://localhost / http://[::1].
          --docx verifies PKZIP/OOXML magic bytes (PK\x03\x04), sanitizes server filenames, refuses symlinks/directories, and requires --force to overwrite existing files.
        """;

    /// <summary>Runs <c>dos-law-check templates</c>.</summary>
    public static async Task<int> RunAsync(string[] args, CliIo io, CancellationToken ct = default)
    {
        var parsed = CliArgParser.Parse(args, BooleanFlags);
        if (parsed.HelpRequested)
        {
            io.Out.WriteLine(HelpText);
            return 0;
        }

        var redactor = CliHelpers.CreateRedactor(parsed, io);
        void WriteOut(string line) => redactor.WriteLine(io.Out, line);
        void WriteErr(string line) => redactor.WriteLine(io.Error, line);

        if (!CliArgParser.ValidateFlags("templates", parsed, AllowedFlags, WriteErr))
        {
            return 2;
        }

        var isJson = parsed.HasBoolFlag("json");
        var force = parsed.HasBoolFlag("force");

        var hasValidateId = parsed.Flags.ContainsKey("validate-id");
        var hasCheckUrl = parsed.Flags.ContainsKey("check-url");
        var hasId = parsed.Flags.ContainsKey("id");
        var hasDocx = parsed.Flags.ContainsKey("docx");

        var activeModes = new List<string>();
        if (hasValidateId) activeModes.Add("--validate-id");
        if (hasCheckUrl) activeModes.Add("--check-url");
        if (hasId) activeModes.Add("--id");
        if (hasDocx) activeModes.Add("--docx");

        if (activeModes.Count > 1)
        {
            WriteErr($"Error: {string.Join(" and ", activeModes)} are mutually exclusive; specify only one mode.");
            return 2;
        }

        // Offline zero-network validator: --validate-id
        if (hasValidateId)
        {
            if (parsed.Positional.Count > 0)
            {
                WriteErr($"Error: unexpected argument \"{parsed.Positional[0]}\" with --validate-id.");
                return 2;
            }

            foreach (var key in parsed.Flags.Keys)
            {
                if (key is not ("validate-id" or "json"))
                {
                    WriteErr($"Error: --{key} cannot be combined with --validate-id.");
                    return 2;
                }
            }

            var rawId = parsed.Flags["validate-id"];
            var valid = CanonicalUri.IsValidTemplateId(rawId);
            var trimmed = rawId.Trim();
            if (valid)
            {
                var isCurated = CanonicalUri.IsValidCuratedTemplateId(trimmed);
                var prefix = isCurated ? "curated" : trimmed.StartsWith("proc:", StringComparison.Ordinal) ? "proc" : "app";
                var sourceType = isCurated ? "curated_contract" : prefix == "proc" ? "procedure_attachment" : "statutory_appendix";
                if (isJson)
                {
                    WriteOut(JsonSerializer.Serialize(new
                    {
                        valid = true,
                        id = trimmed,
                        prefix,
                        source_type = sourceType,
                        is_curated = isCurated,
                    }, CliJson.Indented));
                }
                else
                {
                    WriteOut($"VALID template ID: {trimmed} ({sourceType})");
                }

                return 0;
            }

            const string reason = "Template ID must match ^(?:(?:proc|app):[A-Za-z0-9][A-Za-z0-9._-]{0,190}|curated:[a-z0-9]+(?:-[a-z0-9]+)*)$ (length 5..200; curated: 9..128).";
            if (isJson)
            {
                WriteOut(JsonSerializer.Serialize(new
                {
                    valid = false,
                    id = rawId,
                    is_curated = false,
                    reason,
                }, CliJson.Indented));
            }
            else
            {
                WriteOut($"INVALID template ID: \"{rawId}\" — {reason}");
            }

            return 1;
        }

        // Offline zero-network validator: --check-url
        if (hasCheckUrl)
        {
            if (parsed.Positional.Count > 0)
            {
                WriteErr($"Error: unexpected argument \"{parsed.Positional[0]}\" with --check-url.");
                return 2;
            }

            foreach (var key in parsed.Flags.Keys)
            {
                if (key is not ("check-url" or "json"))
                {
                    WriteErr($"Error: --{key} cannot be combined with --check-url.");
                    return 2;
                }
            }

            var rawUrl = parsed.Flags["check-url"];
            var normalized = CanonicalUri.SanitizeOfficialGovDownloadUrl(rawUrl);
            if (normalized is not null)
            {
                var host = new Uri(normalized).DnsSafeHost.ToLowerInvariant();
                if (isJson)
                {
                    WriteOut(JsonSerializer.Serialize(new
                    {
                        valid = true,
                        official = true,
                        url = rawUrl,
                        normalized_url = normalized,
                        hostname = host,
                    }, CliJson.Indented));
                }
                else
                {
                    WriteOut($"SAFE official government URL: {normalized} (host: {host})");
                }

                return 0;
            }

            const string urlReason = "URL must use https:// with no embedded credentials, default port 443, no control chars/whitespace (<=2048 chars), and host matching *.gov.vn, vbpl.vn, or quochoi.vn.";
            if (isJson)
            {
                WriteOut(JsonSerializer.Serialize(new
                {
                    valid = false,
                    official = false,
                    url = rawUrl,
                    normalized_url = (string?)null,
                    reason = urlReason,
                }, CliJson.Indented));
            }
            else
            {
                WriteOut($"REJECTED URL: \"{rawUrl}\" — {urlReason}");
            }

            return 1;
        }

        // Binary DOCX export mode: --docx <curated:slug> [--out PATH] [--force]
        if (hasDocx)
        {
            if (parsed.Positional.Count > 0)
            {
                WriteErr($"Error: unexpected argument \"{parsed.Positional[0]}\" with --docx.");
                return 2;
            }

            string[] disallowedWithDocx = ["query", "source-type", "status", "domain", "as-of", "page", "limit"];
            foreach (var key in disallowedWithDocx)
            {
                if (parsed.Flags.ContainsKey(key))
                {
                    WriteErr($"Error: --{key} cannot be combined with --docx.");
                    return 2;
                }
            }

            var rawDocxId = parsed.Flags["docx"];
            if (!CanonicalUri.IsValidCuratedTemplateId(rawDocxId))
            {
                WriteErr($"Error: invalid --docx \"{rawDocxId}\". Expected a curated template ID matching ^curated:[a-z0-9]+(?:-[a-z0-9]+)*$ (length 9..128).");
                return 2;
            }

            var cleanId = rawDocxId.Trim();
            string? outDisplayPath = null;
            string? outResolvedPath = null;
            if (parsed.GetFlag("out") is { } rawOut)
            {
                if (!TryValidateOutPath(rawOut, force, out outDisplayPath, out outResolvedPath, out var outErr))
                {
                    WriteErr(outErr);
                    return 1;
                }
            }

            if (!TryCreateRestClient(parsed, io, out var client, out var netErr, out var netExitCode))
            {
                WriteErr(netErr);
                return netExitCode;
            }

            using (client)
            {
                try
                {
                    var download = await client.DownloadTemplateDocxAsync(cleanId, ct).ConfigureAwait(false);
                    if (!HasPkZipHeader(download.Data))
                    {
                        WriteErr("Error: downloaded payload is not a valid OOXML .docx binary (missing PK\\x03\\x04 header).");
                        return 1;
                    }

                    var safeFilename = SanitizeDownloadFilename(download.Filename, cleanId);

                    if (outResolvedPath is not null && outDisplayPath is not null)
                    {
                        if (!TryWriteBinaryFileSafely(outResolvedPath, outDisplayPath, download.Data, force, out var writeErr))
                        {
                            WriteErr(writeErr);
                            return 1;
                        }

                        if (isJson)
                        {
                            WriteOut(JsonSerializer.Serialize(new
                            {
                                ok = true,
                                id = cleanId,
                                @out = outDisplayPath,
                                bytes = download.Data.Length,
                                content_type = download.ContentType,
                                content_disposition = download.ContentDisposition,
                                filename = safeFilename,
                                request_id = download.RequestId,
                            }, CliJson.Indented));
                        }
                        else
                        {
                            WriteOut($"Downloaded DOCX template {cleanId} -> {outDisplayPath} ({download.Data.Length} bytes, {download.ContentType}, filename={safeFilename})");
                        }

                        return 0;
                    }

                    if (isJson)
                    {
                        WriteOut(JsonSerializer.Serialize(new
                        {
                            ok = true,
                            id = cleanId,
                            bytes = download.Data.Length,
                            content_type = download.ContentType,
                            content_disposition = download.ContentDisposition,
                            filename = safeFilename,
                            request_id = download.RequestId,
                        }, CliJson.Indented));
                    }
                    else
                    {
                        WriteOut($"Downloaded DOCX template {cleanId}: {download.Data.Length} bytes | Content-Type: {download.ContentType} | Filename: {safeFilename}");
                    }

                    return 0;
                }
                catch (Exception ex)
                {
                    WriteErr(CliHelpers.FormatCommandError("templates", ex));
                    return 1;
                }
            }
        }

        // Parse shared --as-of for detail & list modes
        string? asOfDate = null;
        if (parsed.GetFlag("as-of") is { } rawAsOf)
        {
            if (!CliArgParser.TryParseIsoDate(rawAsOf, out var validDate))
            {
                WriteErr($"Error: --as-of must be a valid YYYY-MM-DD date (got \"{rawAsOf}\").");
                return 2;
            }

            asOfDate = validDate;
        }

        // Detail mode: --id
        if (hasId)
        {
            if (parsed.Positional.Count > 0)
            {
                WriteErr($"Error: unexpected argument \"{parsed.Positional[0]}\" with --id.");
                return 2;
            }

            string[] disallowedWithId = ["query", "source-type", "status", "domain", "page", "limit", "out", "force"];
            foreach (var key in disallowedWithId)
            {
                if (parsed.Flags.ContainsKey(key))
                {
                    WriteErr($"Error: --{key} cannot be combined with --id.");
                    return 2;
                }
            }

            var rawId = parsed.Flags["id"];
            if (!CanonicalUri.IsValidTemplateId(rawId))
            {
                WriteErr($"Error: invalid --id \"{rawId}\".");
                return 2;
            }

            if (!TryCreateRestClient(parsed, io, out var client, out var netErr, out var netExitCode))
            {
                WriteErr(netErr);
                return netExitCode;
            }

            using (client)
            {
                try
                {
                    var detail = await client.GetTemplateByIdAsync(rawId.Trim(), asOfDate, ct).ConfigureAwait(false);
                    if (isJson)
                    {
                        WriteOut(JsonSerializer.Serialize(detail, CliJson.Indented));
                    }
                    else
                    {
                        WriteOut(FormatTemplateDetail(detail));
                    }

                    return 0;
                }
                catch (Exception ex)
                {
                    WriteErr(CliHelpers.FormatCommandError("templates", ex));
                    return 1;
                }
            }
        }

        if (parsed.Flags.ContainsKey("out"))
        {
            WriteErr("Error: --out can only be used with --docx.");
            return 2;
        }

        if (parsed.Flags.ContainsKey("force"))
        {
            WriteErr("Error: --force can only be used with --docx.");
            return 2;
        }

        // List/search mode
        if (parsed.Positional.Count > 1)
        {
            WriteErr($"Error: unexpected argument \"{parsed.Positional[1]}\" for templates.");
            return 2;
        }

        var posQuery = parsed.Positional.Count == 1 ? parsed.Positional[0] : null;
        var flagQuery = parsed.GetFlag("query");
        if (posQuery is not null && flagQuery is not null)
        {
            WriteErr("Error: pass the templates query either positionally or via --query, not both.");
            return 2;
        }

        var req = new ListTemplatesRequest { AsOfDate = asOfDate };
        var combinedQuery = (posQuery ?? flagQuery)?.Trim();
        if (!string.IsNullOrEmpty(combinedQuery))
        {
            if (combinedQuery.Length > 200)
            {
                WriteErr("Error: templates query must be at most 200 characters.");
                return 2;
            }

            req.Q = combinedQuery;
        }

        if (parsed.GetFlag("source-type") is { } rawSourceType)
        {
            if (!ValidSourceFilters.Contains(rawSourceType))
            {
                WriteErr($"Error: --source-type must be one of: {string.Join(", ", LawConstants.TemplateSourceFilters)}.");
                return 2;
            }

            req.SourceType = rawSourceType;
        }

        if (parsed.GetFlag("status") is { } rawStatus)
        {
            if (!ValidStatusFilters.Contains(rawStatus))
            {
                WriteErr($"Error: --status must be one of: {string.Join(", ", LawConstants.TemplateStatusFilters)}.");
                return 2;
            }

            req.Status = rawStatus;
        }

        if (parsed.GetFlag("domain") is { } rawDomain)
        {
            var cleanDomain = rawDomain.Trim();
            if (cleanDomain.Length is 0 or > 160)
            {
                WriteErr("Error: --domain must be between 1 and 160 characters.");
                return 2;
            }

            req.Domain = cleanDomain;
        }

        if (parsed.GetFlag("page") is { } rawPage)
        {
            if (!CliArgParser.TryParseIntInRange(rawPage, 1, 1000, out var page))
            {
                WriteErr("Error: --page must be an integer between 1 and 1000.");
                return 2;
            }

            req.Page = page;
        }

        if (parsed.GetFlag("limit") is { } rawLimit)
        {
            if (!CliArgParser.TryParseIntInRange(rawLimit, 1, 100, out var limit))
            {
                WriteErr("Error: --limit must be an integer between 1 and 100.");
                return 2;
            }

            req.Limit = limit;
        }

        if (!TryCreateRestClient(parsed, io, out var listClient, out var listNetErr, out var listNetExitCode))
        {
            WriteErr(listNetErr);
            return listNetExitCode;
        }

        using (listClient)
        {
            try
            {
                var list = await listClient.ListTemplatesAsync(req, ct).ConfigureAwait(false);
                if (isJson)
                {
                    WriteOut(JsonSerializer.Serialize(list, CliJson.Indented));
                }
                else
                {
                    WriteOut(FormatTemplatesList(list));
                }

                return 0;
            }
            catch (Exception ex)
            {
                WriteErr(CliHelpers.FormatCommandError("templates", ex));
                return 1;
            }
        }
    }

    /// <summary>Verifies that <paramref name="data"/> starts with the PKZIP/OOXML magic header <c>PK\x03\x04</c>.</summary>
    public static bool HasPkZipHeader(byte[] data) =>
        data.Length >= PkZipMagic.Length &&
        data[0] == PkZipMagic[0] &&
        data[1] == PkZipMagic[1] &&
        data[2] == PkZipMagic[2] &&
        data[3] == PkZipMagic[3];

    /// <summary>Sanitizes a server-supplied download filename to a safe single-segment <c>.docx</c> basename.</summary>
    public static string SanitizeDownloadFilename(string? rawFilename, string curatedTemplateId)
    {
        var slug = curatedTemplateId.StartsWith("curated:", StringComparison.Ordinal)
            ? curatedTemplateId["curated:".Length..]
            : curatedTemplateId;
        var fallback = $"{slug}.docx";

        if (string.IsNullOrWhiteSpace(rawFilename))
        {
            return fallback;
        }

        // Strip any directory components (both POSIX '/' and Windows '\').
        var lastSep = Math.Max(rawFilename.LastIndexOf('/'), rawFilename.LastIndexOf('\\'));
        var baseName = lastSep >= 0 ? rawFilename[(lastSep + 1)..] : rawFilename;

        var sb = new StringBuilder(baseName.Length);
        foreach (var ch in baseName)
        {
            if (ch <= 0x1F || ch == 0x7F)
            {
                continue;
            }

            if ((ch is >= 'a' and <= 'z') ||
                (ch is >= 'A' and <= 'Z') ||
                (ch is >= '0' and <= '9') ||
                ch is '.' or '-' or '_')
            {
                sb.Append(ch);
            }
            else
            {
                sb.Append('_');
            }
        }

        var cleaned = sb.ToString().Trim('.', ' ');
        if (cleaned.Length == 0 || cleaned is "." or "..")
        {
            return fallback;
        }

        if (!cleaned.EndsWith(".docx", StringComparison.OrdinalIgnoreCase))
        {
            cleaned += ".docx";
        }

        return cleaned.Length > 128 ? fallback : cleaned;
    }

    private static bool TryValidateOutPath(
        string rawOut,
        bool force,
        out string displayPath,
        out string resolvedPath,
        out string error)
    {
        displayPath = string.Empty;
        resolvedPath = string.Empty;
        error = string.Empty;

        foreach (var ch in rawOut)
        {
            if (ch <= 0x1F || ch == 0x7F)
            {
                error = "Error: --out path must not contain control characters.";
                return false;
            }
        }

        var trimmed = rawOut.Trim();
        if (trimmed.Length == 0)
        {
            error = "Error: --out requires a non-empty file path.";
            return false;
        }

        resolvedPath = Path.GetFullPath(trimmed);
        displayPath = trimmed;

        if (Directory.Exists(resolvedPath))
        {
            error = $"Error: output path is a directory: {trimmed}.";
            return false;
        }

        var fileInfo = new FileInfo(resolvedPath);
        if (fileInfo.Exists || fileInfo.LinkTarget is not null)
        {
            if (fileInfo.LinkTarget is not null || (fileInfo.Attributes & FileAttributes.ReparsePoint) != 0)
            {
                error = $"Error: refusing to write through symbolic link: {trimmed}.";
                return false;
            }

            if (!force)
            {
                error = $"Error: output file already exists: {trimmed}. Re-run with --force to overwrite.";
                return false;
            }
        }

        return true;
    }

    private static bool TryWriteBinaryFileSafely(
        string resolvedPath,
        string displayPath,
        byte[] data,
        bool force,
        out string error)
    {
        error = string.Empty;
        var parent = Path.GetDirectoryName(resolvedPath);
        if (!string.IsNullOrEmpty(parent))
        {
            Directory.CreateDirectory(parent);
        }

        if (Directory.Exists(resolvedPath))
        {
            error = $"Error: output path is a directory: {displayPath}.";
            return false;
        }

        var info = new FileInfo(resolvedPath);
        if (info.LinkTarget is not null || (info.Exists && (info.Attributes & FileAttributes.ReparsePoint) != 0))
        {
            error = $"Error: refusing to write through symbolic link: {displayPath}.";
            return false;
        }

        try
        {
            var mode = force ? FileMode.Create : FileMode.CreateNew;
            using var fs = new FileStream(resolvedPath, mode, FileAccess.Write, FileShare.None);
            fs.Write(data, 0, data.Length);
            return true;
        }
        catch (IOException) when (!force && File.Exists(resolvedPath))
        {
            error = $"Error: output file already exists: {displayPath}. Re-run with --force to overwrite.";
            return false;
        }
    }

    private static bool TryCreateRestClient(
        ParsedArgs parsed,
        CliIo io,
        out DosLawClient client,
        out string error,
        out int exitCode)
    {
        client = null!;
        exitCode = 1;

        var rawBaseUrl = parsed.GetFlag("base-url") ?? LawConstants.DefaultBaseUrl;
        if (!UrlValidator.TryValidateEndpointUrl(rawBaseUrl, "--base-url", out var baseUrl, out var urlErr))
        {
            error = $"Error: {urlErr}";
            exitCode = 2;
            return false;
        }

        if (!CliHelpers.TryResolveApiKey(parsed, io, out var apiKey, out _, out error))
        {
            exitCode = 1;
            return false;
        }

        client = new DosLawClient(new DosLawClientOptions
        {
            ApiKey = apiKey,
            BaseUrl = baseUrl,
            MaxRetries = 0,
            HttpMessageHandler = io.CreateHttpMessageHandler?.Invoke(),
        });
        return true;
    }

    private static string FormatTemplatesList(TemplatesListResponse output)
    {
        var sb = new StringBuilder();
        sb.AppendLine($"Official Legal Templates (as of {output.AsOfDate}) — {output.Pagination.TotalItems} matching template(s) (page {output.Pagination.Page}/{output.Pagination.TotalPages}, limit {output.Pagination.Limit})");
        if (output.Items.Count == 0)
        {
            sb.AppendLine();
            sb.Append("No matching templates found.");
            return sb.ToString();
        }

        sb.AppendLine();
        sb.AppendLine("Items:");
        for (var i = 0; i < output.Items.Count; i++)
        {
            var item = output.Items[i];
            sb.AppendLine($"  {i + 1}. [{item.SourceType}] {item.Id} | {item.EffectivenessStatus} | {item.Title}");
            var meta = new List<string>();
            if (!string.IsNullOrWhiteSpace(item.Domain)) meta.Add($"Domain: {item.Domain}");
            if (!string.IsNullOrWhiteSpace(item.FormCode)) meta.Add($"Form: {item.FormCode}");
            if (!string.IsNullOrWhiteSpace(item.IssuingBody)) meta.Add($"Issuer: {item.IssuingBody}");
            if (!string.IsNullOrWhiteSpace(item.FileType)) meta.Add($"File: {item.FileType}");
            if (meta.Count > 0)
            {
                sb.AppendLine($"     {string.Join(" | ", meta)}");
            }
        }

        return sb.ToString().TrimEnd();
    }

    private static string FormatTemplateDetail(TemplateDetail detail)
    {
        var sb = new StringBuilder();
        sb.AppendLine($"[{detail.SourceType}] {detail.Id} — {detail.Title}");
        sb.AppendLine($"Status: {detail.EffectivenessStatus} (as of {detail.AsOfDate})");
        if (!string.IsNullOrWhiteSpace(detail.Domain)) sb.AppendLine($"Domain: {detail.Domain}");
        if (!string.IsNullOrWhiteSpace(detail.FormCode)) sb.AppendLine($"Form code: {detail.FormCode}");
        if (!string.IsNullOrWhiteSpace(detail.IssuingBody)) sb.AppendLine($"Issuing body: {detail.IssuingBody}");
        if (!string.IsNullOrWhiteSpace(detail.DownloadUrl)) sb.AppendLine($"Download URL: {detail.DownloadUrl}");
        if (!string.IsNullOrWhiteSpace(detail.DocxDownloadPath)) sb.AppendLine($"DOCX export path: {detail.DocxDownloadPath}");
        if (!string.IsNullOrWhiteSpace(detail.Summary)) sb.AppendLine($"Summary: {CliHelpers.TruncateSingleLine(detail.Summary)}");
        return sb.ToString().TrimEnd();
    }
}
