/** @type {import('next').NextConfig} */

// Default ke localhost, tapi bisa di-override lewat file .env
const PYTHON_BACKEND_URL = (process.env.PYTHON_BACKEND_URL || "").trim().replace(/\/+$/, "");
const BACKEND_IP = process.env.NEXT_PUBLIC_BACKEND_IP || "localhost";
const BACKEND_PROTOCOL = process.env.NEXT_PUBLIC_BACKEND_PROTOCOL || "http";

const getBackendUrl = (port) =>
  PYTHON_BACKEND_URL || `${BACKEND_PROTOCOL}://${BACKEND_IP}:${port}`;

const nextConfig = {
  experimental: {
    cpus: 1,
    workerThreads: false,
    outputFileTracingExcludes: {
      '/api/sure': [
        '../python/**',
        '**/python/**',
        '**/.venv/**',
      ],
    },
  },
  webpack: (config) => {
    config.resolve.fallback = {
      ...config.resolve.fallback,
      '@x402/evm/upto/client': false,
      '@x402/evm/exact/client': false,
      '@x402/core/client': false,
      '@x402/svm/exact/client': false,
      '@x402/evm': false,
      net: false,
      tls: false,
      fs: false,
    };
    config.externals.push('pino-pretty', 'lokijs', 'encoding');
    return config;
  },
  async rewrites() {
    return [
      {
        source: "/api/dcc/:path*",
        destination: `${getBackendUrl(8004)}/api/dcc/:path*`,
      },
      {
        source: "/api/beta/:path*",
        destination: `${getBackendUrl(8012)}/api/beta/:path*`,
      },
    ];
  },
};

module.exports = nextConfig;
