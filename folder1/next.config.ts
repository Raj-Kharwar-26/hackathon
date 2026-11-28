import type { NextConfig } from 'next';

const config: NextConfig = {
  poweredByHeader: false,
  // A local policy answer may run retrieval and generation sequentially on CPU.
  experimental: { proxyTimeout: 390_000 },
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'same-origin' },
          { key: 'X-Frame-Options', value: 'DENY' },
        ],
      },
      {
        source: '/workspace',
        headers: [{ key: 'X-Frame-Options', value: 'SAMEORIGIN' }],
      },
    ];
  },
  async rewrites() {
    const backend = process.env.INTERNAL_API_URL || 'http://127.0.0.1:8000';
    return [
      { source: '/workspace', destination: `${backend}/index.html` },
      { source: '/portal.js', destination: `${backend}/portal.js` },
      { source: '/portal.css', destination: `${backend}/portal.css` },
      {
        source: '/api/real/v1/:path*',
        destination: `${backend}/api/real/v1/:path*`,
      },
    ];
  },
};

export default config;

