export type AppEnvironment = 'development' | 'preview' | 'production';
export type DistributionMode = 'direct' | 'play';

export interface PublicAppConfig {
  appEnv: AppEnvironment;
  isDevelopment: boolean;
  distributionMode: DistributionMode;
}

function parseAppEnv(raw: string | undefined): AppEnvironment {
  if (raw === 'production' || raw === 'preview') {
    return raw;
  }
  return 'development';
}

function parseDistributionMode(raw: string | undefined): DistributionMode {
  return raw === 'play' ? 'play' : 'direct';
}

/**
 * Read-only public runtime configuration.
 * Never store secrets, service-role keys, or BYOK provider keys here.
 */
export function getPublicAppConfig(): PublicAppConfig {
  const appEnv = parseAppEnv(process.env.EXPO_PUBLIC_APP_ENV);
  return {
    appEnv,
    isDevelopment: appEnv === 'development',
    distributionMode: parseDistributionMode(process.env.EXPO_PUBLIC_DISTRIBUTION_MODE),
  };
}
