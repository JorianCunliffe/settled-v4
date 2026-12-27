/** @type {import('next').NextConfig} */
const nextConfig = {
  async headers() {
    return [
      ["settled-capital-and-exit-model.xlsx", "Settled - Capital and exit model.xlsx"],
      ["settled-founder-plan.docx", "Settled - Founder plan.docx"],
      ["settled-master-plan-and-decision-schedule.docx", "Settled - Master plan and decision schedule.docx"],
    ].map(([path, filename]) => ({
      source: `/investors/${path}`,
      headers: [
        { key: "Content-Disposition", value: `attachment; filename="${filename}"` },
        { key: "X-Robots-Tag", value: "noindex, nofollow" },
      ],
    }))
  },
  experimental: {
    serverComponentsExternalPackages: ["@vercel/blob"],
  },
}

module.exports = nextConfig
