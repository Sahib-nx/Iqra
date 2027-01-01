import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

describe('Automatic Release Planner (scripts/plan-release.mjs)', () => {
  const scriptPath = path.resolve('scripts/plan-release.mjs');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'iqra-plan-'));

  afterAll(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  function runPlannerWithManifest(params: {
    status: number;
    manifest?: Record<string, unknown>;
    currentFingerprint: string;
    commitNotes?: string;
  }): { mode: string; versionName: string; versionCode: number; apkTag: string | null } {
    const serverScript = path.join(tmpDir, 'mock-run.mjs');
    const outFile = path.join(tmpDir, `gh-out-${Date.now()}-${Math.random()}.txt`);
    const payload = JSON.stringify(params.manifest ?? {});
    fs.writeFileSync(
      serverScript,
      `
      import { computeReleasePlan, fetchPreviousProductionManifest } from ${JSON.stringify(
        'file://' + scriptPath.replace(/\\/g, '/')
      )};
      const prev = await fetchPreviousProductionManifest('https://example.test/update-manifest.json', async () => ({
        status: ${params.status},
        ok: ${params.status >= 200 && params.status < 300},
        json: async () => (${payload}),
      }));
      const plan = computeReleasePlan({
        currentFingerprint: ${JSON.stringify(params.currentFingerprint)},
        packageVersion: '0.1.0',
        previousManifest: prev,
        commitNotes: ${JSON.stringify(params.commitNotes ?? 'Test commit')},
      });
      console.log(JSON.stringify(plan));
      `,
      'utf8'
    );
    const out = execFileSync('node', [serverScript], {
      encoding: 'utf8',
      env: { ...process.env, GITHUB_OUTPUT: outFile },
    });
    return JSON.parse(out.trim());
  }

  it('chooses baseline native_apk v0.1.0 code 1 when no previous release exists (404)', () => {
    const plan = runPlannerWithManifest({
      status: 404,
      currentFingerprint: 'fp-baseline-1',
    });
    expect(plan.mode).toBe('native_apk');
    expect(plan.versionName).toBe('0.1.0');
    expect(plan.versionCode).toBe(1);
    expect(plan.apkTag).toBe('v0.1.0-code1');
  });

  it('chooses silent OTA (never builds APK) when runtime fingerprint matches live binary', () => {
    const plan = runPlannerWithManifest({
      status: 200,
      manifest: {
        versionName: '0.1.0',
        versionCode: 1,
        runtimeVersion: '2b882122f9776f5145a210602beeeb7cdac143af',
        channel: 'production',
      },
      currentFingerprint: '2b882122f9776f5145a210602beeeb7cdac143af',
      commitNotes: 'fix(auth): persist Supabase session in SecureStore',
    });
    expect(plan.mode).toBe('ota');
    expect(plan.versionCode).toBe(1);
    expect(plan.apkTag).toBeNull();
  });

  it('blocks automatic APK build for caution when fingerprint changes without [build-apk]', () => {
    const plan = runPlannerWithManifest({
      status: 200,
      manifest: {
        versionName: '0.1.0',
        versionCode: 1,
        runtimeVersion: '2b882122f9776f5145a210602beeeb7cdac143af',
        channel: 'production',
      },
      currentFingerprint: '9999999999999999999999999999999999999999',
      commitNotes: 'feat(brand): update adaptive icon and splash config',
    });
    expect(plan.mode).toBe('native_apk_blocked');
    expect(plan.versionName).toBe('0.2.0');
    expect(plan.versionCode).toBe(2);
  });

  it('chooses native_apk and auto-bumps versionCode and minor semver when fingerprint changes with [build-apk]', () => {
    const plan = runPlannerWithManifest({
      status: 200,
      manifest: {
        versionName: '0.1.0',
        versionCode: 1,
        runtimeVersion: '2b882122f9776f5145a210602beeeb7cdac143af',
        channel: 'production',
      },
      currentFingerprint: '9999999999999999999999999999999999999999',
      commitNotes: 'feat(brand): update adaptive icon and splash config [build-apk]',
    });
    expect(plan.mode).toBe('native_apk');
    expect(plan.versionName).toBe('0.2.0');
    expect(plan.versionCode).toBe(2);
    expect(plan.apkTag).toBe('v0.2.0-code2');
  });

  it('fails closed on HTTP 500 or preview channel contamination', () => {
    expect(() =>
      runPlannerWithManifest({
        status: 500,
        currentFingerprint: 'fp-1',
      })
    ).toThrow();

    expect(() =>
      runPlannerWithManifest({
        status: 200,
        manifest: {
          versionName: '0.1.0',
          versionCode: 1,
          runtimeVersion: 'fp-1',
          channel: 'preview',
        },
        currentFingerprint: 'fp-1',
      })
    ).toThrow();
  });

  it('validates all 4 workflows including auto-release.yml push-only trigger and no PR deploy', () => {
    const out = execFileSync('node', [path.resolve('scripts/validate-workflows.mjs')], {
      encoding: 'utf8',
    });
    expect(out).toContain('auto-release.yml');
    expect(out).toContain('ci.yml');
    expect(out).toContain('release-android-apk.yml');
    expect(out).toContain('release-ota.yml');

    const autoYml = fs.readFileSync(path.resolve('.github/workflows/auto-release.yml'), 'utf8');
    expect(autoYml).toContain('cancel-in-progress: false');
    expect(autoYml).not.toContain('pull_request:');
    expect(autoYml).not.toContain('workflow_dispatch:');

    const ciYml = fs.readFileSync(path.resolve('.github/workflows/ci.yml'), 'utf8');
    expect(ciYml).toContain('branches-ignore: [main]');
  });
});
