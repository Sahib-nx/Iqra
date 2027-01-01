import { requireOptionalNativeModule } from 'expo-modules-core';

export type PackageInstallStatus =
  | 'success'
  | 'pending_user_action'
  | 'aborted'
  | 'conflict'
  | 'incompatible'
  | 'invalid'
  | 'storage'
  | 'permission_denied'
  | 'native_module_unavailable'
  | 'error';

export interface ApkArchiveInfo {
  packageName: string;
  versionCode: number;
  versionName: string;
  signerSha256: string | null;
}

export interface PackageInstallResult {
  status: PackageInstallStatus;
  message: string;
  statusCode?: number;
}

interface NativeIqraInstaller {
  canRequestPackageInstalls(): Promise<boolean>;
  openUnknownSourcesSettings(): Promise<boolean>;
  getInstalledSignerSha256(): Promise<string | null>;
  sha256File(fileUri: string): Promise<string>;
  inspectApk(fileUri: string): Promise<ApkArchiveInfo>;
  installApkWithSession(fileUri: string): Promise<PackageInstallResult>;
}

const nativeModule = requireOptionalNativeModule<NativeIqraInstaller>('IqraInstaller');

export function isPackageInstallerNativeAvailable(): boolean {
  return nativeModule !== null;
}

export async function canRequestPackageInstalls(): Promise<boolean> {
  if (!nativeModule) return false;
  return nativeModule.canRequestPackageInstalls();
}

export async function openUnknownSourcesSettings(): Promise<boolean> {
  if (!nativeModule) return false;
  return nativeModule.openUnknownSourcesSettings();
}

export async function getInstalledSignerSha256(): Promise<string | null> {
  if (!nativeModule) return null;
  return nativeModule.getInstalledSignerSha256();
}

export async function sha256LocalFile(fileUri: string): Promise<string | null> {
  if (!nativeModule) return null;
  return nativeModule.sha256File(fileUri);
}

export async function inspectApkArchive(fileUri: string): Promise<ApkArchiveInfo | null> {
  if (!nativeModule) return null;
  return nativeModule.inspectApk(fileUri);
}

export async function installApkViaPackageInstaller(
  fileUri: string
): Promise<PackageInstallResult> {
  if (!nativeModule) {
    return {
      status: 'native_module_unavailable',
      message:
        'Native PackageInstaller session module is unavailable in Expo Go. Use a signed direct Android Development Build or Release APK to test in-app installation.',
    };
  }
  return nativeModule.installApkWithSession(fileUri);
}
