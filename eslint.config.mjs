import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Links open through a NavigationScope, so a tap shows as current at once and the content shows
  // a skeleton while the page loads (src/components/ui/navigation.tsx)
  {
    files: ["src/**/*.{ts,tsx}"],
    ignores: ["src/components/ui/navigation.tsx"],
    rules: {
      "no-restricted-imports": ["error", {
        paths: [{ name: "next/link", message: "Use NavLink from @/components/ui/navigation, which gives instant tap feedback." }],
      }],
    },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
  ]),
]);

export default eslintConfig;
