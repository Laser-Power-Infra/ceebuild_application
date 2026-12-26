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
    // Puja 10-12-2026: factory photos / PDFs / kanta slips up to 20 MB per file (src/lib/factory/uploadFile.ts, one file
    // per request) – 25 MB leaves room for the form around a 20 MB file.
    serverActions: { bodySizeLimit: '25mb' },
    // Server build (03-12-2026): "Collecting page data using 15 workers" crashed the Docker build daemon
    // (memory). Fewer build workers keep the server build inside the Docker VM's memory.
    cpus: 4,
    // Puja 26-12-2026 ("don't load everything from the server"): a page opened in the last 30 s comes back from the
    // browser's own copy (menu back / forward / tab switch) without asking the server. A save still refreshes it at
    // once (server actions revalidate), and the page's Refresh / F5 always reads fresh data.
    staleTimes: { dynamic: 30, static: 300 },
    // proxy.ts buffers matched request bodies; keep its limit in line with the Server Action limit.
    // Next 16.4.6 reads `proxyClientMaxBodySize` (the old `middlewareClientMaxBodySize` is deprecated)
    // but its type file still only lists the old name, so the key is spread in to pass `next build`.
    ...({ proxyClientMaxBodySize: '25mb' } as object),
  },
};

export default nextConfig;
