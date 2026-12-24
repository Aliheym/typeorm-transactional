import type { HeadConfig } from 'vitepress';

const cloudflareSiteToken = '2c4283c964b9405a9a83b66d11ba8094';

export const visitorStatsScript: HeadConfig = [
  'script',
  {
    type: 'module',
    src: 'https://static.cloudflareinsights.com/beacon.min.js',
    'data-cf-beacon': JSON.stringify({ token: cloudflareSiteToken }),
  },
];
