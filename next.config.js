/** @type {import('next').NextConfig} */
const nextConfig = {
  async headers() {
    return [{
      source: "/investors/settled-capital-and-exit-model.xlsx",
      headers: [
        { key: "Content-Disposition", value: 'attachment; filename="Settled - Capital and exit model.xlsx"' },
        { key: "X-Robots-Tag", value: "noindex, nofollow" },
      ],
    }]
  },
  experimental: {
    serverComponentsExternalPackages: ["@vercel/blob"],
  },
}

module.exports = nextConfig
