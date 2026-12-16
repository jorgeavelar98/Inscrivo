import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

// A booking's status and price change only through src/lib/booking/change.ts, which checks the
// version the caller read and closes open card sessions after every change
const CHANGE_FILE = "src/lib/booking/change.ts";
const BOOKING_CHANGES = [{
  selector: "CallExpression[callee.property.name='rpc'][arguments.0.value=/^(transition_booking|adjust_booking_price)$/]",
  message: "Change bookings with changeBookingStatus / changeBookingPrice (src/lib/booking/change.ts).",
}];

// Leaving for a page outside the app goes through leaveFor, which reloads a page the browser's
// Back button restores from its back-forward cache (no button stays busy from before)
const LEAVE_FILE = "src/components/ui/leave.ts";
const LEAVING = [
  { selector: "MemberExpression[property.name=/^(assign|replace)$/][object.name='location']", message: "Use leaveFor (or goToCheckout) from @/components/ui/leave." },
  { selector: "MemberExpression[property.name=/^(assign|replace)$/][object.property.name='location']", message: "Use leaveFor (or goToCheckout) from @/components/ui/leave." },
  { selector: "AssignmentExpression > MemberExpression.left[property.name='href']", message: "Use leaveFor (or goToCheckout) from @/components/ui/leave." },
];

// Emails that must arrive go through the outbox (src/lib/email/outbox.ts), which retries them;
// sendEmail directly only for sign-in codes and team invites, where the person waits on screen
const EMAIL_SENDERS = ["src/lib/email/outbox.ts", "src/lib/booking/flow-actions.ts", "src/lib/team/actions.ts", "src/lib/email/send.ts", "src/**/*.test.ts"];
const EMAIL_SENDER = [{ name: "@/lib/email/send", importNames: ["sendEmail"], message: "Queue booking emails in the outbox (src/lib/booking/email-jobs.ts), which retries them." }];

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
        paths: [{ name: "next/link", message: "Use NavLink from @/components/ui/navigation, which gives instant tap feedback." }, ...EMAIL_SENDER],
      }],
    },
  },
  // Restricted syntax: each rule applies everywhere but the one file that owns it (ESLint keeps
  // one no-restricted-syntax setting per file, so the owners get the other rules only)
  { files: ["src/**/*.{ts,tsx}"], ignores: [CHANGE_FILE, LEAVE_FILE, "src/**/*.test.ts"], rules: { "no-restricted-syntax": ["error", ...BOOKING_CHANGES, ...LEAVING] } },
  { files: [CHANGE_FILE], rules: { "no-restricted-syntax": ["error", ...LEAVING] } },
  { files: [LEAVE_FILE], rules: { "no-restricted-syntax": ["error", ...BOOKING_CHANGES] } },
  // Only the outbox and the two emails a person waits for on screen send directly
  {
    files: EMAIL_SENDERS,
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
