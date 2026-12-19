#!/usr/bin/env node
/**
 * Zero-Maven Central Portal bundle packager for the DOS Legal Core Java SDK (`ai.dos:dos-law`).
 *
 * Uses only the Node.js standard library and JDK 17+/21 CLI tools (`javac`, `jar`, `javadoc`,
 * plus optional `gpg` when `--sign` is specified) to build Maven Central Portal-compliant
 * release artifacts:
 *   - `<artifactId>-<version>.jar`
 *   - `<artifactId>-<version>-sources.jar`
 *   - `<artifactId>-<version>-javadoc.jar`
 *   - `<artifactId>-<version>.pom`
 *   - `.md5` (32-char lowercase hex) and `.sha1` (40-char lowercase hex) checksums for all 4
 *   - Optional `.asc` detached ASCII-armored GPG signatures (`--sign`)
 *   - Optional Central Portal upload `.zip` with `<groupPath>/<artifactId>/<version>/*` layout
 *     and no `META-INF/MANIFEST.MF` (`--portal-zip <path>`)
 */

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, "..");
const JAVA_SDK_DIR = path.join(REPO_ROOT, "sdks", "java");
const POM_PATH = path.join(JAVA_SDK_DIR, "pom.xml");
const SRC_MAIN_JAVA_DIR = path.join(JAVA_SDK_DIR, "src", "main", "java");

const USAGE = `Usage: node scripts/pack-java-bundle.mjs [options]

Options:
  --out-dir <dir>           Output directory for Maven artifacts (default: release-artifacts/java)
  --sign                    Generate detached ASCII-armored GPG .asc signatures for the 4 artifacts
  --passphrase-env <name>   Env var holding GPG passphrase when --sign is set (default: MAVEN_GPG_PASSPHRASE)
  --portal-zip <path>       Package Maven Central Portal upload .zip (<groupPath>/<artifactId>/<version>/*)
  -h, --help                Show this help message
`;

function parseArgs(argv) {
  const opts = {
    outDir: "release-artifacts/java",
    sign: false,
    passphraseEnv: "MAVEN_GPG_PASSPHRASE",
    portalZip: null,
    help: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "-h" || arg === "--help") {
      opts.help = true;
      continue;
    }
    if (arg === "--sign") {
      opts.sign = true;
      continue;
    }
    if (arg === "--out-dir" || arg.startsWith("--out-dir=")) {
      const value = arg.includes("=") ? arg.slice("--out-dir=".length) : argv[++i];
      if (!value || value.startsWith("-")) {
        throw new Error("--out-dir requires a directory path");
      }
      opts.outDir = value;
      continue;
    }
    if (arg === "--passphrase-env" || arg.startsWith("--passphrase-env=")) {
      const value = arg.includes("=") ? arg.slice("--passphrase-env=".length) : argv[++i];
      if (!value || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(value)) {
        throw new Error("--passphrase-env requires a valid environment variable name");
      }
      opts.passphraseEnv = value;
      continue;
    }
    if (arg === "--portal-zip" || arg.startsWith("--portal-zip=")) {
      const value = arg.includes("=") ? arg.slice("--portal-zip=".length) : argv[++i];
      if (!value || value.startsWith("-")) {
        throw new Error("--portal-zip requires an output .zip file path");
      }
      opts.portalZip = value;
      continue;
    }
    throw new Error(`Unknown argument: ${arg}`);
  }

  return opts;
}

function parsePomCoordinates(pomPath) {
  if (!fs.existsSync(pomPath)) {
    throw new Error(`POM file not found: ${pomPath}`);
  }
  const raw = fs.readFileSync(pomPath, "utf8");
  const withoutComments = raw.replace(/<!--[\s\S]*?-->/g, "");
  const topLevel = withoutComments.replace(
    /<(parent|build|dependencies|dependencyManagement|profiles|reporting|repositories|pluginRepositories|distributionManagement|licenses|developers|contributors|scm|organization|issueManagement|ciManagement|mailingLists)\b[\s\S]*?<\/\1>/g,
    ""
  );

  const readTag = (tag) => {
    const match = topLevel.match(new RegExp(`<${tag}\\s*>\\s*([^<]+?)\\s*<\\/${tag}>`));
    return match ? match[1].trim() : "";
  };

  const coords = {
    groupId: readTag("groupId"),
    artifactId: readTag("artifactId"),
    version: readTag("version"),
  };

  for (const [key, value] of Object.entries(coords)) {
    if (!value) {
      throw new Error(`Missing or empty <${key}> in ${pomPath}`);
    }
    if (!/^[A-Za-z0-9._-]+$/.test(value) || value.includes("..") || value.startsWith(".") || value.endsWith(".")) {
      throw new Error(`Invalid <${key}> value "${value}" in ${pomPath}`);
    }
  }

  return coords;
}

function collectJavaFiles(dir) {
  const results = [];
  const walk = (current) => {
    const entries = fs.readdirSync(current, { withFileTypes: true });
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      const fullPath = path.join(current, entry.name);
      if (entry.isDirectory()) {
        walk(fullPath);
      } else if (entry.isFile() && entry.name.endsWith(".java")) {
        results.push(fullPath);
      }
    }
  };
  walk(dir);
  return results;
}

function runTool(cmd, args, options = {}) {
  const result = spawnSync(cmd, args, {
    encoding: "utf8",
    stdio: [options.input !== undefined ? "pipe" : "ignore", "pipe", "pipe"],
    input: options.input,
    cwd: options.cwd,
  });

  if (result.error) {
    throw new Error(`Failed to execute "${cmd}": ${result.error.message}`);
  }
  if (result.status !== 0) {
    const stderr = (result.stderr || "").trim();
    const stdout = (result.stdout || "").trim();
    const details = [stderr, stdout].filter(Boolean).join("\n");
    throw new Error(
      `Command "${cmd} ${args.join(" ")}" failed with exit code ${result.status}${details ? `:\n${details}` : ""}`
    );
  }
  return result;
}

function writeChecksums(filePath) {
  const data = fs.readFileSync(filePath);
  const md5 = createHash("md5").update(data).digest("hex");
  const sha1 = createHash("sha1").update(data).digest("hex");
  const md5Path = `${filePath}.md5`;
  const sha1Path = `${filePath}.sha1`;
  fs.writeFileSync(md5Path, md5, "ascii");
  fs.writeFileSync(sha1Path, sha1, "ascii");
  return [md5Path, sha1Path];
}

function signArtifact(filePath, passphraseEnv) {
  const ascPath = `${filePath}.asc`;
  const passphrase = process.env[passphraseEnv];
  const gpgArgs = [
    "--batch",
    "--yes",
    "--pinentry-mode",
    "loopback",
    "--armor",
    "--detach-sign",
  ];
  const runOpts = {};
  if (typeof passphrase === "string" && passphrase.length > 0) {
    gpgArgs.push("--passphrase-fd", "0");
    runOpts.input = passphrase;
  }
  gpgArgs.push("--output", ascPath, filePath);
  runTool("gpg", gpgArgs, runOpts);
  return ascPath;
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    process.stdout.write(USAGE);
    return;
  }

  const { groupId, artifactId, version } = parsePomCoordinates(POM_PATH);
  if (!fs.existsSync(SRC_MAIN_JAVA_DIR)) {
    throw new Error(`Java source directory not found: ${SRC_MAIN_JAVA_DIR}`);
  }
  const javaFiles = collectJavaFiles(SRC_MAIN_JAVA_DIR);
  if (javaFiles.length === 0) {
    throw new Error(`No .java source files found under ${SRC_MAIN_JAVA_DIR}`);
  }

  const outDir = path.resolve(opts.outDir);
  fs.mkdirSync(outDir, { recursive: true });

  const baseName = `${artifactId}-${version}`;
  const mainJarPath = path.join(outDir, `${baseName}.jar`);
  const sourcesJarPath = path.join(outDir, `${baseName}-sources.jar`);
  const javadocJarPath = path.join(outDir, `${baseName}-javadoc.jar`);
  const pomOutPath = path.join(outDir, `${baseName}.pom`);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "dos-law-java-bundle-"));
  try {
    const classesDir = path.join(tmpDir, "classes");
    const sourcesStagingDir = path.join(tmpDir, "sources");
    const javadocDir = path.join(tmpDir, "javadoc");
    fs.mkdirSync(classesDir, { recursive: true });
    fs.mkdirSync(sourcesStagingDir, { recursive: true });
    fs.mkdirSync(javadocDir, { recursive: true });

    // 1. Compile Java sources targeting Java 17 and package primary JAR
    runTool("javac", [
      "--release",
      "17",
      "-encoding",
      "UTF-8",
      "-Xlint:all",
      "-Werror",
      "-d",
      classesDir,
      ...javaFiles,
    ]);
    runTool("jar", ["--create", "--file", mainJarPath, "-C", classesDir, "."]);

    // 2. Stage only .java sources (preserving package paths) and package -sources.jar
    for (const srcFile of javaFiles) {
      const relPath = path.relative(SRC_MAIN_JAVA_DIR, srcFile);
      const destFile = path.join(sourcesStagingDir, relPath);
      fs.mkdirSync(path.dirname(destFile), { recursive: true });
      fs.copyFileSync(srcFile, destFile);
    }
    runTool("jar", ["--create", "--file", sourcesJarPath, "-C", sourcesStagingDir, "."]);

    // 3. Generate Javadoc targeting Java 17 and package -javadoc.jar
    runTool("javadoc", [
      "--release",
      "17",
      "-encoding",
      "UTF-8",
      "-charset",
      "UTF-8",
      "-docencoding",
      "UTF-8",
      "-Xdoclint:none",
      "-quiet",
      "-d",
      javadocDir,
      ...javaFiles,
    ]);
    runTool("jar", ["--create", "--file", javadocJarPath, "-C", javadocDir, "."]);

    // 4. Copy POM file
    fs.copyFileSync(POM_PATH, pomOutPath);

    // 5. Generate lowercase hex .md5 and .sha1 checksums (and optional GPG .asc signatures)
    const primaryArtifacts = [mainJarPath, sourcesJarPath, javadocJarPath, pomOutPath];
    const generatedFiles = [...primaryArtifacts];

    for (const artifact of primaryArtifacts) {
      const checksumFiles = writeChecksums(artifact);
      generatedFiles.push(...checksumFiles);
      if (opts.sign) {
        const ascPath = signArtifact(artifact, opts.passphraseEnv);
        generatedFiles.push(ascPath);
      }
    }

    // 6. Optional Maven Central Portal upload .zip (no META-INF/MANIFEST.MF)
    let portalZipOut = null;
    if (opts.portalZip) {
      portalZipOut = path.resolve(opts.portalZip);
      fs.mkdirSync(path.dirname(portalZipOut), { recursive: true });
      if (fs.existsSync(portalZipOut)) {
        fs.rmSync(portalZipOut, { force: true });
      }

      const portalStagingDir = path.join(tmpDir, "portal");
      const artifactPortalDir = path.join(
        portalStagingDir,
        ...groupId.split("."),
        artifactId,
        version
      );
      fs.mkdirSync(artifactPortalDir, { recursive: true });

      for (const file of generatedFiles) {
        fs.copyFileSync(file, path.join(artifactPortalDir, path.basename(file)));
      }

      runTool("jar", [
        "--create",
        "--file",
        portalZipOut,
        "--no-manifest",
        "-C",
        portalStagingDir,
        ".",
      ]);
    }

    process.stdout.write(
      `Packed ${groupId}:${artifactId}:${version} (${generatedFiles.length} files) into ${outDir}\n`
    );
    if (portalZipOut) {
      process.stdout.write(`Created Maven Central Portal bundle zip: ${portalZipOut}\n`);
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

try {
  main();
} catch (err) {
  process.stderr.write(`Error: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
}
