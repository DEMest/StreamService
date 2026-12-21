const apiUpstream = process.env.API_UPSTREAM ?? "http://localhost:3001";
const studioUpstream = process.env.STUDIO_ASSISTANT_UPSTREAM;
const studioChat = "/v1/org/events/assistant/chat";

/** @type {import('next').NextConfig} */
const nextConfig = {
  async rewrites() {
    const api = { source: "/api/:path*", destination: `${apiUpstream}/:path*` };
    // В k3s чат Студии вместе со списком бесед обслуживает отдельный процесс.
    if (!studioUpstream) return [api];
    return [
      { source: `/api${studioChat}`, destination: `${studioUpstream}${studioChat}` },
      { source: `/api${studioChat}/sessions/:path*`, destination: `${studioUpstream}${studioChat}/sessions/:path*` },
      api,
    ];
  },
};

export default nextConfig;
