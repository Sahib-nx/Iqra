#!/usr/bin/env node
/**
 * Validates all GitHub Actions workflow files under `.github/workflows/`.
 * Uses the repository's installed `js-yaml` parser (no extra dependency).
 */
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
const yaml = require('js-yaml');

const PINNED_REF_RE = /@([a-f0-9]{40}|v\d+(\.\d+\.\d+)?)$/;
const SECRET_IN_RUN_RE = /\$\{\{\s*secrets\./;
const REQUIRES_NODE_MODULES_RE = /\b(eas\s+(build|update)\b|expo\s+config\b|expo-doctor\b|@expo\/fingerprint\b)/;
const NPM_CI_RE = /\bnpm\s+ci\b/;

export function validateWorkflowDirectory(dirPath = path.resolve('.github/workflows')) {
  if (!fs.existsSync(dirPath)) {
    return { ok: false, files: [], errors: [`Directory not found: ${dirPath}`] };
  }

  const files = fs
    .readdirSync(dirPath)
    .filter((f) => f.endsWith('.yml') || f.endsWith('.yaml'))
    .sort();

  const errors = [];
  if (files.length === 0) {
    errors.push('No workflow YAML files found.');
  }

  for (const file of files) {
    const fullPath = path.join(dirPath, file);
    const raw = fs.readFileSync(fullPath, 'utf8');
    let doc;
    try {
      doc = yaml.load(raw);
    } catch (err) {
      errors.push(`${file}: YAML parse error — ${err instanceof Error ? err.message : String(err)}`);
      continue;
    }

    if (!doc || typeof doc !== 'object') {
      errors.push(`${file}: workflow document is empty.`);
      continue;
    }
    if (!doc.name || typeof doc.name !== 'string') {
      errors.push(`${file}: missing top-level "name".`);
    }
    if (!doc.on) {
      errors.push(`${file}: missing top-level "on" triggers.`);
    }
    if (!doc.permissions && !hasJobPermissions(doc.jobs)) {
      errors.push(`${file}: missing explicit least-privilege "permissions".`);
    }
    if (!doc.concurrency) {
      errors.push(`${file}: missing "concurrency" configuration.`);
    }
    if (!doc.jobs || typeof doc.jobs !== 'object' || Object.keys(doc.jobs).length === 0) {
      errors.push(`${file}: missing "jobs".`);
      continue;
    }

    // Ensure PRs can never auto-publish updates/releases, and legacy manual
    // release-* workflows never auto-trigger on push or pull_request.
    const triggers = typeof doc.on === 'string' ? [doc.on] : Object.keys(doc.on);
    if (file === 'auto-release.yml') {
      if (triggers.includes('pull_request')) {
        errors.push(`${file}: auto-release workflow must not trigger on pull_request.`);
      }
      if (!triggers.includes('push')) {
        errors.push(`${file}: auto-release workflow must trigger on push to main.`);
      }
    } else if (file.startsWith('release-')) {
      if (triggers.includes('push') || triggers.includes('pull_request')) {
        errors.push(`${file}: manual release workflow must not auto-trigger on push or pull_request.`);
      }
    }

    for (const [jobId, job] of Object.entries(doc.jobs)) {
      if (!job || typeof job !== 'object' || !Array.isArray(job.steps)) {
        errors.push(`${file} [${jobId}]: missing steps array.`);
        continue;
      }
      let hasNpmCi = false;
      for (const step of job.steps) {
        if (typeof step.uses === 'string' && !PINNED_REF_RE.test(step.uses)) {
          errors.push(`${file} [${jobId}]: action "${step.uses}" is not pinned to a major/semver tag or SHA.`);
        }
        if (typeof step.run === 'string') {
          if (SECRET_IN_RUN_RE.test(step.run)) {
            errors.push(
              `${file} [${jobId}] "${step.name ?? 'unnamed'}": avoid interpolating secrets directly in run shell script; pass via env:`
            );
          }
          if (REQUIRES_NODE_MODULES_RE.test(step.run) && !hasNpmCi) {
            errors.push(
              `${file} [${jobId}] "${step.name ?? 'unnamed'}": runs Expo/EAS command before "npm ci" has installed node_modules.`
            );
          }
          if (NPM_CI_RE.test(step.run)) {
            hasNpmCi = true;
          }
        }
      }
    }
  }

  return { ok: errors.length === 0, files, errors };
}

function hasJobPermissions(jobs) {
  if (!jobs || typeof jobs !== 'object') return false;
  return Object.values(jobs).every((j) => j && typeof j === 'object' && Boolean(j.permissions));
}

const isDirectRun =
  process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isDirectRun) {
  const result = validateWorkflowDirectory();
  if (!result.ok) {
    console.error('Workflow validation FAILED:');
    for (const e of result.errors) console.error(`  - ${e}`);
    process.exit(1);
  }
  console.log(`Workflow validation PASSED (${result.files.length} files): ${result.files.join(', ')}`);
}
