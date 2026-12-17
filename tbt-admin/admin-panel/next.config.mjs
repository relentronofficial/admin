import { withSentryConfig } from "@sentry/nextjs";

/** @type {import('next').NextConfig} */
const nextConfig = {
  // REQUIRED for Docker/Cloud Run — Dockerfile copies .next/standalone; removing this breaks the container
  output: "standalone",
  eslint: { ignoreDuringBuilds: true },
  poweredByHeader: false,
  // Browser security headers. The admin panel is never shown inside another
  // site's frame (clickjacking), always uses HTTPS, and only it may use the
  // camera / microphone (live calls) and location.
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: [
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
          { key: "Permissions-Policy", value: "camera=(self), microphone=(self), geolocation=(self)" },
        ],
      },
    ];
  },
  images: {
    // The image resizer (/_next/image) is reachable without login, and Next 14 has
    // critical advisories in it (RCE via crafted SVG / AVIF). The admin panel does
    // not need resizing: images load straight from their source; /_next/image now 404s.
    // Revisit after the Next.js upgrade.
    unoptimized: true,
    remotePatterns: [
      {
        protocol: 'https',
        hostname: 'i.pravatar.cc',
      },
      {
        protocol: 'https',
        hostname: 'tamil-business-tribe-cdn.b-cdn.net',
      },
      {
        protocol: 'https',
        hostname: '*.supabase.co',
      },
    ],
  },
};

export default withSentryConfig(nextConfig, {
  org: "tamil-business-tribe",
  project: "tbt-admin-panel",
  silent: !process.env.CI,
  widenClientFileUpload: true,
  sourcemaps: { deleteSourcemapsAfterUpload: true },
  disableLogger: true,
});
