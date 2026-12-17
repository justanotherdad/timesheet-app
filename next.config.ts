import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  // Serve local images as static files. Vercel's image optimizer was returning
  // a broken image for the header logo after the Pro upgrade.
  images: {
    unoptimized: true,
  },
  // Cloudflare Pages handles output automatically - no standalone needed
  
  // Add timeout configurations for Cloudflare Pages
  experimental: {
    // Increase timeout for server-side operations
    serverActions: {
      bodySizeLimit: '2mb',
    },
  },
  
  // Optimize for Cloudflare Pages
  reactStrictMode: true,
  
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
          { key: 'X-XSS-Protection', value: '1; mode=block' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
          {
            key: 'Strict-Transport-Security',
            value: 'max-age=31536000; includeSubDomains; preload',
          },
          {
            key: 'Content-Security-Policy',
            value: [
              "default-src 'self'",
              "script-src 'self' 'unsafe-inline' 'unsafe-eval' https://www.google.com https://www.gstatic.com https://static.cloudflareinsights.com https://challenges.cloudflare.com",
              "frame-src 'self' blob: https://www.google.com https://recaptcha.google.com https://challenges.cloudflare.com https://www.youtube.com https://www.youtube-nocookie.com https://player.vimeo.com https://view.officeapps.live.com https://*.officeapps.live.com",
              "media-src 'self' blob:",
              "object-src 'self' blob:",
              "style-src 'self' 'unsafe-inline'",
              "img-src 'self' data: https: blob:",
              "font-src 'self' data:",
              "connect-src 'self' https://*.supabase.co wss://*.supabase.co https://www.google.com https://challenges.cloudflare.com",
            ].join('; '),
          },
        ],
      },
    ];
  },
};

export default nextConfig;