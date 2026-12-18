import path from 'node:path';
import type { NextConfig } from 'next';
import { BASE_PATH, PROXY_HEADER } from '@mustlist/schema/constants';

const securityHeaders = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Content-Security-Policy', value: "frame-ancestors 'none'" },
];

const nextConfig: NextConfig = {
  // Served at https://ridamagrawal.com/library. Every route and asset starts with /library.
  basePath: BASE_PATH,
  // Avatars show GitHub photos only with live GitHub data (never for the sample's
  // made-up handles). A flag, never the token itself.
  env: {
    NEXT_PUBLIC_MUSTLIST_AVATARS: process.env.MUSTLIST_GITHUB_TOKEN ? 'github' : '',
    // Proposals from the editor open pull requests through the GitHub App (a flag, never the key).
    NEXT_PUBLIC_MUSTLIST_SITE_PROPOSALS:
      process.env.GITHUB_APP_ID && process.env.GITHUB_APP_PRIVATE_KEY ? '1' : '',
  },
  cacheComponents: true,
  partialPrefetching: true,
  // Workspace packages ship TypeScript source.
  transpilePackages: [
    '@mustlist/schema',
    '@mustlist/build',
    '@mustlist/mcp',
    '@mustlist/validator',
  ],
  // Pages are prerendered, but unknown URLs still read dist/ at request time.
  outputFileTracingRoot: path.join(import.meta.dirname, '..', '..'),
  outputFileTracingIncludes: { '/*': ['../../dist/**/*'] },
  async rewrites() {
    // /library/<topic>/<stack>.md -> the raw-markdown route handler.
    // basePath is added to both sides automatically. `\\.` is a literal dot.
    return [
      {
        source: '/:topic([a-z0-9-]+)/:stack([a-z0-9-]+)\\.md',
        destination: '/api/raw/:topic/:stack',
      },
    ];
  },
  async redirects() {
    // Pages folded into the community UI (D-021).
    return [
      { source: '/contribute', destination: '/how-it-works', permanent: true },
      { source: '/discuss', destination: '/requests', permanent: true },
      { source: '/changelog', destination: '/activity', permanent: true },
    ];
  },
  async headers() {
    return [
      { source: '/:path*', headers: securityHeaders },
      {
        // Keep the vercel.app copy out of search results. Requests that come through
        // ridamagrawal.com also carry the vercel.app Host, so the proxy header decides.
        source: '/:path*',
        has: [{ type: 'host', value: '.+\\.vercel\\.app' }],
        missing: [{ type: 'header', key: PROXY_HEADER }],
        headers: [{ key: 'X-Robots-Tag', value: 'noindex' }],
      },
    ];
  },
};

export default nextConfig;
