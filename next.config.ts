import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // For Docker: set OUTPUT=standalone in Docker build env.
  // For local dev/prod: leave unset so next start works normally.
  // ...(process.env.NEXT_OUTPUT === 'standalone' ? { output: 'standalone' } : {})
  output: 'standalone',
   allowedDevOrigins: ['192.168.1.200'],
  experimental: {
    // Client BOM workbooks are sent to Server Actions (limit checked again in modules/bom/server/workbook.ts).
    serverActions: { bodySizeLimit: '21mb' },
    // Server build (03-12-2026): "Collecting page data using 15 workers" crashed the Docker build daemon
    // (memory). Fewer build workers keep the server build inside the Docker VM's memory.
    cpus: 4,
    // proxy.ts buffers matched request bodies; keep its limit in line with the Server Action limit.
    // Next 16.4.6 reads `proxyClientMaxBodySize` (the old `middlewareClientMaxBodySize` is deprecated)
    // but its type file still only lists the old name, so the key is spread in to pass `next build`.
    ...({ proxyClientMaxBodySize: '21mb' } as object),
  },
};

export default nextConfig;
