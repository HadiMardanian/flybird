/**
 * Cloudflare API token template URL.
 *
 * The dashboard pre-fills the token form from `permissionGroupKeys`, so the user
 * only has to press "Create token" and copy the value back. Keys and the URL
 * shape come from Cloudflare's "API token template URLs" documentation:
 * https://developers.cloudflare.com/fundamentals/api/how-to/account-owned-token-template/
 */
export const CLOUDFLARE_TOKEN_PERMISSIONS = [
  { key: 'workers_scripts', type: 'edit' },
  { key: 'account_settings', type: 'read' },
  { key: 'workers_kv_storage', type: 'edit' },
] as const;

export const CLOUDFLARE_TOKEN_NAME = 'TeleFlow Studio';

export function buildCloudflareTokenUrl(name: string = CLOUDFLARE_TOKEN_NAME): string {
  const permissions = encodeURIComponent(JSON.stringify(CLOUDFLARE_TOKEN_PERMISSIONS));
  return (
    'https://dash.cloudflare.com/profile/api-tokens' +
    `?permissionGroupKeys=${permissions}` +
    '&accountId=*&zoneId=all' +
    `&name=${encodeURIComponent(name)}`
  );
}
