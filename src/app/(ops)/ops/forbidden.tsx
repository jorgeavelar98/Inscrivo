import { signOut } from '@/lib/auth/actions'
import { getOperatorAccess } from '@/lib/operator-auth'
import { OPS_LOGIN_PATH } from '@/lib/operator-access'
import { Icon } from '@/components/ui/Icon'
import OpsGate from './_components/OpsGate'

/**
 * The 403 for /ops: someone signed in, but not with a confirmed email in OPERATOR_EMAILS
 * (requireOperator() calls forbidden()). Sign-out leads back to the operator sign-in.
 */
export default async function OperatorForbidden() {
  const access = await getOperatorAccess()
  const email = access.status === 'forbidden' ? access.email : null

  return (
    <OpsGate icon="lock" title="Operators only">
      <p className="mt-2 text-sm leading-relaxed text-white/70">
        {email ? (
          <>
            You’re signed in as <span className="font-medium text-white">{email}</span>, which doesn’t have operator access.
          </>
        ) : (
          'This account doesn’t have operator access.'
        )}
      </p>
      <form action={signOut.bind(null, OPS_LOGIN_PATH)} className="mt-6">
        <button
          type="submit"
          className="inline-flex items-center gap-2 rounded-full border border-white/20 bg-white/5 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-white/10"
        >
          <Icon name="logout" className="h-4 w-4" />
          Sign in with another email
        </button>
      </form>
    </OpsGate>
  )
}
