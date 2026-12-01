import { build } from "esbuild";

await build({
  entryPoints: {
    lumostudy: "server/http/vercelHandler.ts",
    "material-queue": "server/study/vercelQueueHandler.ts",
    "vercel-access": "server/http/vercelAccess.ts",
  },
  outdir: "server/vercel-runtime",
  outExtension: { ".js": ".cjs" },
  platform: "node",
  target: "node22",
  format: "cjs",
  bundle: true,
  packages: "external",
});
