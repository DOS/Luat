#!/usr/bin/env node
/**
 * Validates package manifests, version parity, Apache-2.0 licensing, zero runtime
 * dependencies, zero retired `law.dos.ai` references, and registry-required
 * metadata across all 8 DOS/Luat SDKs and `server.json`.
 *
 * Pure Node.js standard library (zero external dependencies).
 */

import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const REPO_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));

const SEMVER_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;
const RETIRED_HOST_RE = /\blaw\.dos\.ai\b/i;

function stripTomlComment(line) {
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === "'" && !inDouble) {
      inSingle = !inSingle;
    } else if (ch === '"' && !inSingle && line[i - 1] !== "\\") {
      inDouble = !inDouble;
    } else if (ch === "#" && !inSingle && !inDouble) {
      return line.slice(0, i);
    }
  }
  return line;
}

/**
 * Minimal TOML section/key extractor sufficient for `pyproject.toml` and `Cargo.toml`.
 * Groups raw `key = value` entries under their `[section]` header.
 */
function parseSimpleTomlSections(tomlText) {
  const sections = Object.create(null);
  let current = "";
  sections[current] = [];
  const lines = String(tomlText).split(/\r?\n/);

  for (let i = 0; i < lines.length; i += 1) {
    const clean = stripTomlComment(lines[i]).trim();
    if (!clean) continue;

    const arrayTable = clean.match(/^\[\[([^\]]+)\]\]$/);
    if (arrayTable) {
      current = arrayTable[1].trim();
      if (!sections[current]) sections[current] = [];
      continue;
    }

    const table = clean.match(/^\[([^\]]+)\]$/);
    if (table) {
      current = table[1].trim();
      if (!sections[current]) sections[current] = [];
      continue;
    }

    const eqIdx = clean.indexOf("=");
    if (eqIdx === -1) continue;
    const key = clean.slice(0, eqIdx).trim();
    let value = clean.slice(eqIdx + 1).trim();

    // Handle multi-line arrays (`[ ... ]`)
    if (value.startsWith("[") && !value.endsWith("]")) {
      while (i + 1 < lines.length && !value.endsWith("]")) {
        i += 1;
        const nextClean = stripTomlComment(lines[i]).trim();
        if (nextClean) value += ` ${nextClean}`;
      }
    }

    sections[current].push({ key, value });
  }

  return sections;
}

function getTomlValue(sections, sectionName, key) {
  const entries = sections[sectionName] ?? [];
  const found = entries.find((e) => e.key === key);
  return found ? found.value : undefined;
}

function parseTomlString(raw) {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2) {
    try {
      return JSON.parse(trimmed);
    } catch {
      return null;
    }
  }
  if (trimmed.startsWith("'") && trimmed.endsWith("'") && trimmed.length >= 2) {
    return trimmed.slice(1, -1);
  }
  return null;
}

function parseTomlStringArray(raw) {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed.startsWith("[") || !trimmed.endsWith("]")) return null;
  const inner = trimmed.slice(1, -1).trim();
  if (!inner) return [];
  const items = [];
  let current = "";
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < inner.length; i += 1) {
    const ch = inner[i];
    if (ch === "'" && !inDouble) {
      inSingle = !inSingle;
      current += ch;
    } else if (ch === '"' && !inSingle && inner[i - 1] !== "\\") {
      inDouble = !inDouble;
      current += ch;
    } else if (ch === "," && !inSingle && !inDouble) {
      if (current.trim()) items.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }
  if (current.trim()) items.push(current.trim());
  const parsed = items.map(parseTomlString);
  return parsed.every((item) => typeof item === "string") ? parsed : null;
}

function stripXmlComments(xml) {
  return xml.replace(/<!--[\s\S]*?-->/g, "");
}

function readXmlTag(xml, tag) {
  const match = xml.match(new RegExp(`<${tag}\\s*>\\s*([^<]+?)\\s*<\\/${tag}>`));
  return match ? match[1].trim() : null;
}

export function validatePackageManifests(repoRoot = REPO_ROOT) {
  const errors = [];
  const versions = [];

  const check = (condition, message) => {
    if (!condition) errors.push(message);
  };

  const readText = (relPath) => {
    const fullPath = join(repoRoot, relPath);
    if (!existsSync(fullPath)) {
      errors.push(`Missing required file: ${relPath}`);
      return null;
    }
    const text = readFileSync(fullPath, "utf8");
    if (RETIRED_HOST_RE.test(text)) {
      errors.push(`${relPath} contains retired law.dos.ai reference`);
    }
    return text;
  };

  const recordVersion = (label, version) => {
    if (typeof version !== "string" || !SEMVER_RE.test(version)) {
      errors.push(`${label} version must be valid SemVer, got ${JSON.stringify(version)}`);
      return;
    }
    versions.push({ label, version });
  };

  // 1. TypeScript SDK (sdks/typescript)
  const tsPkgRaw = readText("sdks/typescript/package.json");
  if (tsPkgRaw !== null) {
    let tsPkg;
    try {
      tsPkg = JSON.parse(tsPkgRaw);
    } catch (err) {
      errors.push(`sdks/typescript/package.json invalid JSON: ${err.message}`);
    }
    if (tsPkg) {
      check(tsPkg.name === "@dos.ai/law", `TS package.json name must be "@dos.ai/law", got ${JSON.stringify(tsPkg.name)}`);
      check(tsPkg.license === "Apache-2.0", `TS package.json license must be "Apache-2.0", got ${JSON.stringify(tsPkg.license)}`);
      check(tsPkg.mcpName === "ai.dos/law", `TS package.json mcpName must be "ai.dos/law", got ${JSON.stringify(tsPkg.mcpName)}`);
      check(
        tsPkg.publishConfig?.access === "public",
        `TS package.json publishConfig.access must be "public"`
      );
      const depCount = tsPkg.dependencies ? Object.keys(tsPkg.dependencies).length : 0;
      check(depCount === 0, `TS package.json must have zero runtime dependencies, found ${depCount}`);
      recordVersion("sdks/typescript/package.json", tsPkg.version);
    }
  }
  const tsMcpRaw = readText("sdks/typescript/src/mcp.ts");
  if (tsMcpRaw !== null) {
    const match = tsMcpRaw.match(/options\.clientVersion\s*\?\?\s*["']([^"']+)["']/);
    recordVersion("sdks/typescript/src/mcp.ts (clientVersion)", match?.[1] ?? null);
  }

  // 2. Python SDK (sdks/python)
  const pyProjectRaw = readText("sdks/python/pyproject.toml");
  if (pyProjectRaw !== null) {
    const sections = parseSimpleTomlSections(pyProjectRaw);
    const pyName = parseTomlString(getTomlValue(sections, "project", "name"));
    const pyVersion = parseTomlString(getTomlValue(sections, "project", "version"));
    const pyLicenseRaw = getTomlValue(sections, "project", "license") ?? "";
    const pyDepsRaw = getTomlValue(sections, "project", "dependencies");
    const pyDeps = parseTomlStringArray(pyDepsRaw);

    check(pyName === "dos-law", `Python pyproject.toml name must be "dos-law", got ${JSON.stringify(pyName)}`);
    check(
      pyLicenseRaw.includes("Apache-2.0"),
      `Python pyproject.toml license must specify Apache-2.0, got ${JSON.stringify(pyLicenseRaw)}`
    );
    check(
      Array.isArray(pyDeps) && pyDeps.length === 0,
      `Python pyproject.toml dependencies must be empty [], got ${JSON.stringify(pyDepsRaw)}`
    );
    recordVersion("sdks/python/pyproject.toml", pyVersion);
  }
  const pyInitRaw = readText("sdks/python/src/dos_law/__init__.py");
  if (pyInitRaw !== null) {
    const match = pyInitRaw.match(/^__version__\s*=\s*["']([^"']+)["']/m);
    recordVersion("sdks/python/src/dos_law/__init__.py (__version__)", match?.[1] ?? null);
  }
  const pyMcpRaw = readText("sdks/python/src/dos_law/mcp.py");
  if (pyMcpRaw !== null) {
    const match = pyMcpRaw.match(/client_version:\s*str\s*=\s*["']([^"']+)["']/);
    recordVersion("sdks/python/src/dos_law/mcp.py (client_version)", match?.[1] ?? null);
  }
  const pyAsyncRaw = readText("sdks/python/src/dos_law/async_client.py");
  if (pyAsyncRaw !== null) {
    const match = pyAsyncRaw.match(/client_version:\s*str\s*=\s*["']([^"']+)["']/);
    recordVersion("sdks/python/src/dos_law/async_client.py (client_version)", match?.[1] ?? null);
  }

  // 3. Go SDK (sdks/go)
  const goModRaw = readText("sdks/go/go.mod");
  if (goModRaw !== null) {
    const modMatch = goModRaw.match(/^module\s+(\S+)/m);
    check(
      modMatch?.[1] === "github.com/DOS/Luat/sdks/go",
      `Go go.mod module must be "github.com/DOS/Luat/sdks/go", got ${JSON.stringify(modMatch?.[1])}`
    );
    check(
      !/^\s*require\b/m.test(goModRaw),
      `Go go.mod must have zero require directives`
    );
  }
  const goTypesRaw = readText("sdks/go/types.go");
  if (goTypesRaw !== null) {
    const match = goTypesRaw.match(/\bSDKVersion\s*=\s*"([^"]+)"/);
    recordVersion("sdks/go/types.go (SDKVersion)", match?.[1] ?? null);
  }

  // 4. PHP SDK (sdks/php)
  const phpComposerRaw = readText("sdks/php/composer.json");
  if (phpComposerRaw !== null) {
    let composer;
    try {
      composer = JSON.parse(phpComposerRaw);
    } catch (err) {
      errors.push(`sdks/php/composer.json invalid JSON: ${err.message}`);
    }
    if (composer) {
      check(composer.name === "dos-ai/law", `PHP composer.json name must be "dos-ai/law", got ${JSON.stringify(composer.name)}`);
      check(composer.license === "Apache-2.0", `PHP composer.json license must be "Apache-2.0", got ${JSON.stringify(composer.license)}`);
      check(
        !("version" in composer),
        `PHP composer.json must omit "version" field (Packagist derives version from Git tags)`
      );
      check(
        Array.isArray(composer.authors) && composer.authors.length > 0,
        `PHP composer.json must define non-empty "authors"`
      );
      check(
        composer.support && typeof composer.support === "object" && Boolean(composer.support.issues) && Boolean(composer.support.source),
        `PHP composer.json must define "support" with "issues" and "source"`
      );
      check(
        Array.isArray(composer.archive?.exclude) &&
          composer.archive.exclude.includes("/tests") &&
          composer.archive.exclude.includes("/bin/conformance.php"),
        `PHP composer.json must define "archive.exclude" excluding "/tests" and "/bin/conformance.php"`
      );
      const reqKeys = Object.keys(composer.require ?? {});
      const disallowedReqs = reqKeys.filter((k) => k !== "php" && !k.startsWith("ext-"));
      check(
        reqKeys.includes("php") && disallowedReqs.length === 0,
        `PHP composer.json "require" must only list "php" and "ext-*" extensions, found disallowed: ${JSON.stringify(disallowedReqs)}`
      );
      const reqDevKeys = Object.keys(composer["require-dev"] ?? {});
      check(
        reqDevKeys.length === 0,
        `PHP composer.json must have zero "require-dev" packages, found ${JSON.stringify(reqDevKeys)}`
      );
    }
  }
  const phpVersionRaw = readText("sdks/php/src/Version.php");
  if (phpVersionRaw !== null) {
    const match = phpVersionRaw.match(/SDK_VERSION\s*=\s*['"]([^'"]+)['"]/);
    recordVersion("sdks/php/src/Version.php (SDK_VERSION)", match?.[1] ?? null);
  }

  // 5. .NET SDK (sdks/dotnet)
  const csprojRaw = readText("sdks/dotnet/src/Dos.Law/Dos.Law.csproj");
  if (csprojRaw !== null) {
    const csproj = stripXmlComments(csprojRaw);
    check(readXmlTag(csproj, "PackageId") === "Dos.Law", `.NET Dos.Law.csproj <PackageId> must be "Dos.Law"`);
    check(
      readXmlTag(csproj, "PackageLicenseExpression") === "Apache-2.0",
      `.NET Dos.Law.csproj <PackageLicenseExpression> must be "Apache-2.0"`
    );
    check(
      readXmlTag(csproj, "PackageReadmeFile") === "README.md",
      `.NET Dos.Law.csproj <PackageReadmeFile> must be "README.md"`
    );
    check(readXmlTag(csproj, "IncludeSymbols") === "true", `.NET Dos.Law.csproj <IncludeSymbols> must be "true"`);
    check(
      readXmlTag(csproj, "SymbolPackageFormat") === "snupkg",
      `.NET Dos.Law.csproj <SymbolPackageFormat> must be "snupkg"`
    );
    check(readXmlTag(csproj, "Deterministic") === "true", `.NET Dos.Law.csproj <Deterministic> must be "true"`);
    check(
      !/<PackageReference\b/i.test(csproj),
      `.NET Dos.Law.csproj must have zero <PackageReference> entries`
    );
    recordVersion("sdks/dotnet/src/Dos.Law/Dos.Law.csproj", readXmlTag(csproj, "Version"));
  }
  const dotnetConstRaw = readText("sdks/dotnet/src/Dos.Law/Constants.cs");
  if (dotnetConstRaw !== null) {
    const match = dotnetConstRaw.match(/\bSdkVersion\s*=\s*"([^"]+)"/);
    recordVersion("sdks/dotnet/src/Dos.Law/Constants.cs (SdkVersion)", match?.[1] ?? null);
  }
  const dotnetCliCsprojRaw = readText("sdks/dotnet/src/Dos.Law.Cli/Dos.Law.Cli.csproj");
  if (dotnetCliCsprojRaw !== null) {
    const cliCsproj = stripXmlComments(dotnetCliCsprojRaw);
    check(
      readXmlTag(cliCsproj, "PackageId") === "Dos.Law.Cli",
      `.NET Dos.Law.Cli.csproj <PackageId> must be "Dos.Law.Cli"`
    );
    check(
      readXmlTag(cliCsproj, "PackAsTool") === "true",
      `.NET Dos.Law.Cli.csproj <PackAsTool> must be "true"`
    );
    check(
      readXmlTag(cliCsproj, "ToolCommandName") === "dos-law-check",
      `.NET Dos.Law.Cli.csproj <ToolCommandName> must be "dos-law-check"`
    );
    check(
      readXmlTag(cliCsproj, "PackageLicenseExpression") === "Apache-2.0",
      `.NET Dos.Law.Cli.csproj <PackageLicenseExpression> must be "Apache-2.0"`
    );
    check(
      readXmlTag(cliCsproj, "PackageReadmeFile") === "README.md",
      `.NET Dos.Law.Cli.csproj <PackageReadmeFile> must be "README.md"`
    );
    check(
      readXmlTag(cliCsproj, "Deterministic") === "true",
      `.NET Dos.Law.Cli.csproj <Deterministic> must be "true"`
    );
    check(
      !/<PackageReference\b/i.test(cliCsproj),
      `.NET Dos.Law.Cli.csproj must have zero <PackageReference> entries`
    );
    recordVersion("sdks/dotnet/src/Dos.Law.Cli/Dos.Law.Cli.csproj", readXmlTag(cliCsproj, "Version"));
  }

  // 6. Java SDK (sdks/java)
  const pomRaw = readText("sdks/java/pom.xml");
  if (pomRaw !== null) {
    const pom = stripXmlComments(pomRaw);
    const topLevelPom = pom.replace(
      /<(parent|build|dependencies|dependencyManagement|profiles|reporting|repositories|pluginRepositories|distributionManagement|licenses|developers|contributors|scm|organization|issueManagement|ciManagement|mailingLists)\b[\s\S]*?<\/\1>/g,
      ""
    );
    check(readXmlTag(topLevelPom, "groupId") === "ai.dos", `Java pom.xml <groupId> must be "ai.dos"`);
    check(readXmlTag(topLevelPom, "artifactId") === "dos-law", `Java pom.xml <artifactId> must be "dos-law"`);
    recordVersion("sdks/java/pom.xml", readXmlTag(topLevelPom, "version"));

    const licenseBlock = pom.match(/<licenses>([\s\S]*?)<\/licenses>/)?.[1] ?? "";
    check(
      licenseBlock.includes("Apache") &&
        licenseBlock.includes("2.0") &&
        licenseBlock.includes("LICENSE-2.0"),
      `Java pom.xml <licenses> must specify Apache License, Version 2.0`
    );
    check(/<developers>[\s\S]*?<developer>[\s\S]*?<\/developer>[\s\S]*?<\/developers>/.test(pom), `Java pom.xml must define <developers> for Maven Central`);
    check(/<scm>[\s\S]*?<connection>[\s\S]*?<\/scm>/.test(pom), `Java pom.xml must define <scm> for Maven Central`);
    check(!/<dependency\b/i.test(pom), `Java pom.xml must have zero <dependency> entries`);
  }
  const javaConstRaw = readText("sdks/java/src/main/java/ai/dos/law/LawConstants.java");
  if (javaConstRaw !== null) {
    const match = javaConstRaw.match(/\bSDK_VERSION\s*=\s*"([^"]+)"/);
    recordVersion("sdks/java/src/main/java/ai/dos/law/LawConstants.java (SDK_VERSION)", match?.[1] ?? null);
  }

  // 7. Rust SDK (sdks/rust)
  const cargoRaw = readText("sdks/rust/Cargo.toml");
  if (cargoRaw !== null) {
    const sections = parseSimpleTomlSections(cargoRaw);
    const rustName = parseTomlString(getTomlValue(sections, "package", "name"));
    const rustVersion = parseTomlString(getTomlValue(sections, "package", "version"));
    const rustLicense = parseTomlString(getTomlValue(sections, "package", "license"));
    const rustReadme = parseTomlString(getTomlValue(sections, "package", "readme"));
    const rustAuthors = parseTomlStringArray(getTomlValue(sections, "package", "authors"));
    const rustInclude = parseTomlStringArray(getTomlValue(sections, "package", "include"));

    check(rustName === "dos-law", `Rust Cargo.toml name must be "dos-law", got ${JSON.stringify(rustName)}`);
    check(rustLicense === "Apache-2.0", `Rust Cargo.toml license must be "Apache-2.0", got ${JSON.stringify(rustLicense)}`);
    check(rustReadme === "README.md", `Rust Cargo.toml readme must be "README.md", got ${JSON.stringify(rustReadme)}`);
    check(
      Array.isArray(rustAuthors) && rustAuthors.length > 0,
      `Rust Cargo.toml must define non-empty authors`
    );
    check(
      Array.isArray(rustInclude) && rustInclude.length > 0,
      `Rust Cargo.toml must define non-empty include`
    );
    for (const depSection of ["dependencies", "dev-dependencies", "build-dependencies"]) {
      const entries = sections[depSection] ?? [];
      check(
        entries.length === 0,
        `Rust Cargo.toml [${depSection}] must be empty, found ${entries.length} entries`
      );
    }
    recordVersion("sdks/rust/Cargo.toml", rustVersion);
  }
  const rustConstRaw = readText("sdks/rust/src/constants.rs");
  if (rustConstRaw !== null) {
    const verMatch = rustConstRaw.match(/\bSDK_VERSION:\s*&str\s*=\s*"([^"]+)"/);
    recordVersion("sdks/rust/src/constants.rs (SDK_VERSION)", verMatch?.[1] ?? null);
    const uaMatch = rustConstRaw.match(/\bDEFAULT_USER_AGENT:\s*&str\s*=\s*"dos-law-rust\/([^"]+)"/);
    recordVersion("sdks/rust/src/constants.rs (DEFAULT_USER_AGENT)", uaMatch?.[1] ?? null);
  }

  // 8. Ruby SDK (sdks/ruby)
  const rubyGemspecRaw = readText("sdks/ruby/dos-law.gemspec");
  if (rubyGemspecRaw !== null) {
    check(
      /spec\.name\s*=\s*["']dos-law["']/.test(rubyGemspecRaw),
      `Ruby dos-law.gemspec spec.name must be "dos-law"`
    );
    check(
      /spec\.version\s*=\s*DosLaw::VERSION\b/.test(rubyGemspecRaw),
      `Ruby dos-law.gemspec spec.version must reference DosLaw::VERSION`
    );
    check(
      /spec\.license\s*=\s*["']Apache-2\.0["']/.test(rubyGemspecRaw),
      `Ruby dos-law.gemspec spec.license must be "Apache-2.0"`
    );
    check(
      /spec\.required_ruby_version\s*=\s*["']>=\s*3\.2(?:\.0)?["']/.test(rubyGemspecRaw),
      `Ruby dos-law.gemspec spec.required_ruby_version must be ">= 3.2.0"`
    );
    check(
      /spec\.homepage\s*=\s*["']https:\/\/luat\.app["']/.test(rubyGemspecRaw),
      `Ruby dos-law.gemspec spec.homepage must be "https://luat.app"`
    );
    check(
      !/\badd_(?:runtime_)?dependency\b/.test(rubyGemspecRaw),
      `Ruby dos-law.gemspec must have zero runtime dependencies`
    );
  }
  const rubyVersionRaw = readText("sdks/ruby/lib/dos_law/version.rb");
  if (rubyVersionRaw !== null) {
    const verMatch = rubyVersionRaw.match(/\bVERSION\s*=\s*["']([^"']+)["']/);
    recordVersion("sdks/ruby/lib/dos_law/version.rb (VERSION)", verMatch?.[1] ?? null);
    check(
      rubyVersionRaw.includes('DEFAULT_BASE_URL = "https://api.dos.ai/v1/law"'),
      `Ruby version.rb must set DEFAULT_BASE_URL = "https://api.dos.ai/v1/law"`
    );
    check(
      rubyVersionRaw.includes('DEFAULT_MCP_URL = "https://api.dos.ai/mcp/law"'),
      `Ruby version.rb must set DEFAULT_MCP_URL = "https://api.dos.ai/mcp/law"`
    );
  }

  // 9. Official MCP Registry manifest (server.json)
  const serverJsonRaw = readText("server.json");
  if (serverJsonRaw !== null) {
    let serverJson;
    try {
      serverJson = JSON.parse(serverJsonRaw);
    } catch (err) {
      errors.push(`server.json invalid JSON: ${err.message}`);
    }
    if (serverJson) {
      recordVersion("server.json (version)", serverJson.version);
      recordVersion("server.json (packages[0].version)", serverJson.packages?.[0]?.version ?? null);
    }
  }

  // Cross-manifest version parity check
  const canonicalVersion = versions[0]?.version ?? null;
  if (canonicalVersion) {
    for (const entry of versions) {
      if (entry.version !== canonicalVersion) {
        errors.push(
          `Version parity mismatch: ${entry.label} has "${entry.version}", expected "${canonicalVersion}" (from ${versions[0].label})`
        );
      }
    }
  }

  return {
    ok: errors.length === 0,
    version: canonicalVersion,
    checkedCount: versions.length,
    errors,
  };
}

function main() {
  const result = validatePackageManifests(REPO_ROOT);
  if (!result.ok) {
    process.stderr.write(
      `Package manifest validation FAILED (${result.errors.length} error${result.errors.length === 1 ? "" : "s"}):\n`
    );
    for (const err of result.errors) {
      process.stderr.write(`  - ${err}\n`);
    }
    process.exit(1);
  }
  process.stdout.write(
    `OK: All 8 SDK package manifests & server.json passed validation at version ${result.version} (${result.checkedCount} version anchors verified, Apache-2.0, zero runtime dependencies).\n`
  );
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  main();
}
