namespace Dos.Law.Cli;

/// <summary>
/// Top-level entrypoint and command router for <c>dos-law-check</c> (<c>Dos.Law.Cli</c>).
/// </summary>
public static class CliApp
{
    /// <summary>Root CLI help text.</summary>
    public static string HelpText => $"""
        dos-law-check {LawConstants.SdkVersion} — Zero-dependency .NET 8+ CLI for DOS Legal Core API & MCP 2025-03-26

        Usage:
          dos-law-check <command> [options]
          dos-law-check --version | -v
          dos-law-check --help | -h

        Commands:
          doctor       Verify SDK version, .NET runtime, URL safety, API key (redacted), REST /health & MCP handshake
          mcp-test     Run Streamable HTTP MCP 2025-03-26 verification (initialize -> tools/list [20] -> 6 safe tools/call)
          templates    Offline-validate template IDs/gov URLs, search/inspect templates, and export curated .docx files
          catalog      Browse and search the Vietnamese Legal Catalog (/v1/law/catalog) with q validation & degraded warnings
          hs           Search/inspect Vietnam HS codes & tariff rates, calculate landed tax, and normalize HS codes offline (/v1/law/hs-codes)
          procedures   Search/inspect Vietnam Administrative Procedures (TTHC) with Legal-Basis Drift Alerts & offline code validation (/v1/law/procedures)

        Examples:
          dos-law-check doctor --mock --json
          dos-law-check mcp-test --mock --all --json
          dos-law-check templates --validate-id curated:hd-dich-vu --json
          dos-law-check templates --check-url https://dichvucong.gov.vn/p/home/mau-01.docx
          dos-law-check catalog --q "hóa đơn điện tử" --limit 5

        Run `dos-law-check <command> --help` for subcommand options.
        """;

    /// <summary>Executes the CLI with the specified arguments and I/O context.</summary>
    public static async Task<int> RunAsync(string[] args, CliIo io, CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(args);
        ArgumentNullException.ThrowIfNull(io);

        if (args.Length == 0 || args[0] is "-h" or "--help" or "help")
        {
            io.Out.WriteLine(HelpText);
            return 0;
        }

        if (args[0] is "-v" or "--version" or "version")
        {
            io.Out.WriteLine($"dos-law-check {LawConstants.SdkVersion} (Dos.Law {LawConstants.SdkVersion})");
            return 0;
        }

        var command = args[0];
        var rest = args.Length > 1 ? args[1..] : Array.Empty<string>();

        return command switch
        {
            "doctor" => await DoctorCommand.RunAsync(rest, io, cancellationToken).ConfigureAwait(false),
            "mcp-test" => await McpTestCommand.RunAsync(rest, io, cancellationToken).ConfigureAwait(false),
            "templates" => await TemplatesCommand.RunAsync(rest, io, cancellationToken).ConfigureAwait(false),
            "catalog" => await CatalogCommand.RunAsync(rest, io, cancellationToken).ConfigureAwait(false),
            "hs" => await HsCommand.RunAsync(rest, io, cancellationToken).ConfigureAwait(false),
            "procedures" => await ProceduresCommand.RunAsync(rest, io, cancellationToken).ConfigureAwait(false),
            _ => HandleUnknownCommand(command, io),
        };
    }

    private static int HandleUnknownCommand(string command, CliIo io)
    {
        var safeCommand = new SecretRedactor([]).Redact(command);
        io.Error.WriteLine($"Error: unknown command '{safeCommand}'. Run `dos-law-check --help` for usage.");
        return 2;
    }
}
