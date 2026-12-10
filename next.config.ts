import type { NextConfig } from 'next';

const isDev = process.env.NODE_ENV === 'development';

/**
 * The application serves no third-party scripts, styles, fonts or images, so
 * the policy allows only its own origin. Inline script is allowed because the
 * framework writes its page data that way on prerendered pages.
 */
const contentSecurityPolicy = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ''}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self'",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

const securityHeaders = [
  { key: 'Content-Security-Policy', value: contentSecurityPolicy },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Referrer-Policy', value: 'same-origin' },
  { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(), payment=(), usb=()' },
  // Browsers apply this only on HTTPS responses.
  { key: 'Strict-Transport-Security', value: 'max-age=31536000' },
];

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  // A self-contained server folder for the container image.
  output: 'standalone',
  poweredByHeader: false,
  reactStrictMode: true,
  // Development server only: also answer when opened as 127.0.0.1.
  allowedDevOrigins: ['127.0.0.1'],
  experimental: {
    // Every screen is drawn in the browser after the sign-in check, so the development-time
    // "instant navigation" check has no page content to examine. Check only pages that ask for it.
    instantInsights: { validationLevel: 'manual-warning' },
  },
  async headers() {
    return [{ source: '/(.*)', headers: securityHeaders }];
  },
};

export default nextConfig;
