/** @type {import('next').NextConfig} */
const nextConfig = {
  async redirects() {
    return [{
      source: "/investors/settled-master-plan-and-decision-schedule.docx",
      destination: "/investors/settled-founder-plan.docx",
      permanent: true,
    }]
  },
  async headers() {
    return [
      ["settled-capital-and-exit-model.xlsx", "Settled - Capital and exit model.xlsx"],
      ["settled-founder-plan.docx", "Settled - Founder plan and decision schedule.docx"],
    ].map(([path, filename]) => ({
      source: `/investors/${path}`,
      headers: [
        { key: "Content-Disposition", value: `attachment; filename="${filename}"` },
        { key: "X-Robots-Tag", value: "noindex, nofollow" },
      ],
    }))
  },
  experimental: {
    // The Next 14.0 Vercel tracer recurses through the semver Range /
    // Comparator cycle when it skips sharp for the built-in image optimizer.
    // Trace the review image runtime explicitly, including the native binaries.
    outputFileTracingExcludes: {
      "next-server": ["**/node_modules/semver/classes/comparator.js"],
    },
    outputFileTracingIncludes: {
      "/api/campaigns": [
        "./node_modules/sharp/lib/**/*",
        "./node_modules/sharp/package.json",
        "./node_modules/@img/**/*",
        "./node_modules/detect-libc/**/*",
        "./node_modules/semver/**/*",
      ],
    },
    serverComponentsExternalPackages: ["@vercel/blob", "sharp"],
  },
}

module.exports = nextConfig
