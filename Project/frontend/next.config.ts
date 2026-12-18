import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  reactStrictMode: true,
  ...(process.env.NEXT_DIST_DIR ? { distDir: process.env.NEXT_DIST_DIR } : {}),
  ...(process.env.PLAYWRIGHT === '1' ? { devIndicators: false } : {}),
  async rewrites() {
    const backend = process.env.BACKEND_API_URL?.replace(/\/$/, '') ?? '';
    return [
      {
        source: '/api/:path*',
        destination: `${backend}/api/:path*`,
      },
    ];
  },
};

export default nextConfig;
