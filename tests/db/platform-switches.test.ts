import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { SEED, adminClient, anonClient, userClient } from './local'

/**
 * The platform switches that were env vars or code (src/lib/platform/settings.ts,
 * public.update_platform_settings): each saved and logged in one transaction, refused when wrong
 * (by zod and by the table), and each changing what the app does on the next read, with no deploy:
 * the support address, the contact inbox, who gets alerts, the lead assignees, the Google button
 * (and its action), and SMS codes (only with Twilio). Nobody but the service role reads or writes them.
 */
const ACTOR = 'switches-test@example.com'
const mocks = vi.hoisted(() => ({ sent: [] as { to: string; replyTo?: string | null; subject: string }[] }))
vi.mock('@/lib/supabase/admin', async () => {
  const { adminClient: local } = await import('./local')
  return { createAdminClient: () => local() }
})
vi.mock('@/lib/cache', async (original) => ({ ...(await original<object>()), cachedRead: <T,>(fn: T) => fn }))
vi.mock('next/cache', async (original) => ({ ...(await original<object>()), revalidateTag: () => {} }))
vi.mock('next/navigation', async (original) => ({
  ...(await original<object>()),
  redirect: (to: string) => {
    throw new Error(`redirect:${to}`)
  },
}))
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { signInWithOAuth: async () => ({ data: { url: 'https://accounts.google.test/o' }, error: null }) } }),
}))
vi.mock('next/headers', () => ({ headers: async () => new Headers({ host: 'app.localhost:3000' }) }))
vi.mock('@/lib/email/send', () => ({
  sendEmail: async (email: { to: string; replyTo?: string | null; subject: string }) => {
    mocks.sent.push(email)
    return { sent: true }
  },
}))

const { PlatformSettingRefused, getPlatformSettingsNow, googleSignInEnabled, phoneVerificationEnabled, supportEmail, updatePlatformSettings } = await import('@/lib/platform/settings')
const { operatorAddresses } = await import('@/lib/billing/email-jobs')
const { getAssignees } = await import('@/lib/leads-server')
const { signInWithGoogle } = await import('@/lib/auth/actions')
const { sendContactInquiry } = await import('@/lib/contact')
const { PLATFORM } = await import('@/lib/brand')

const admin = adminClient()
let original: Awaited<ReturnType<typeof getPlatformSettingsNow>>
const log = async () =>
  ((await admin.from('platform_activity').select('details').eq('actor_email', ACTOR).eq('action', 'platform.settings').order('created_at')).data ?? []).map((r) => r.details)

beforeAll(async () => {
  original = await getPlatformSettingsNow()
})
afterEach(async () => {
  vi.unstubAllEnvs()
  mocks.sent = []
  await admin
    .from('platform_settings')
    .update({
      support_email: original.supportEmail,
      contact_inbox: original.contactInbox,
      alert_emails: original.alertEmails,
      lead_assignees: original.leadAssignees,
      google_sign_in: original.googleSignIn,
      phone_verification: original.phoneVerification,
    })
    .eq('id', true)
  await admin.from('platform_activity').delete().eq('actor_email', ACTOR)
})
afterAll(async () => {
  await admin.from('operators').delete().eq('email', 'switches-added@example.com')
})

describe('each switch changes what the app does, logged', () => {
  it('support email: the brand address until set, then the setting; back to the brand once cleared', async () => {
    expect(await supportEmail()).toBe(PLATFORM.email.support)
    await updatePlatformSettings({ supportEmail: ' Help@Example.com ' }, ACTOR)
    expect(await supportEmail()).toBe('help@example.com')
    await updatePlatformSettings({ supportEmail: null }, ACTOR)
    expect(await supportEmail()).toBe(PLATFORM.email.support)
    expect(await log()).toEqual([{ support_email: { from: null, to: 'help@example.com' } }, { support_email: { from: 'help@example.com', to: null } }])
  })

  it('the contact form sends to the inbox set now, with the visitor as reply-to', async () => {
    await updatePlatformSettings({ contactInbox: 'inbox@example.com' }, ACTOR)
    expect(await sendContactInquiry({ name: 'Ana', email: 'ana@example.com', business: 'Ana’s Nails', phone: null, message: '<b>hi</b>' })).toEqual({ sent: true })
    expect(mocks.sent).toEqual([expect.objectContaining({ to: 'inbox@example.com', replyTo: 'ana@example.com' })])
    expect(mocks.sent[0].subject).toContain('Ana’s Nails')
    expect(await log()).toEqual([{ contact_inbox: { from: original.contactInbox, to: 'inbox@example.com' } }])
  })

  it('alerts go to every operator (permanent and added) until a list is set, then to the list', async () => {
    vi.stubEnv('OPERATOR_EMAILS', 'root-a@example.com, root-b@example.com')
    await admin.from('operators').insert({ email: 'switches-added@example.com' })
    expect((await operatorAddresses()).sort()).toEqual(['root-a@example.com', 'root-b@example.com', 'switches-added@example.com'])
    await updatePlatformSettings({ alertEmails: ['Alerts@Example.com', 'alerts@example.com'] }, ACTOR)
    expect(await operatorAddresses()).toEqual(['alerts@example.com'])
  })

  it('lead assignees: the env list until set, then the setting, even empty', async () => {
    vi.stubEnv('OPERATOR_ASSIGNEES', 'Ana, Bo')
    expect(await getAssignees({ fresh: true })).toEqual(['Ana', 'Bo'])
    await updatePlatformSettings({ leadAssignees: [' Cy '] }, ACTOR)
    expect(await getAssignees({ fresh: true })).toEqual(['Cy'])
    await updatePlatformSettings({ leadAssignees: [] }, ACTOR)
    expect(await getAssignees({ fresh: true })).toEqual([])
  })

  it('Google: follows the env flag until set; off hides the button and refuses the action', async () => {
    vi.stubEnv('NEXT_PUBLIC_GOOGLE_AUTH_ENABLED', 'true')
    expect(await googleSignInEnabled()).toBe(true)
    await expect(signInWithGoogle('/')).rejects.toThrow('redirect:https://accounts.google.test/o')
    await updatePlatformSettings({ googleSignIn: false }, ACTOR)
    expect(await googleSignInEnabled()).toBe(false)
    await expect(signInWithGoogle('/')).rejects.toThrow('redirect:/login?error=oauth')
    vi.stubEnv('NEXT_PUBLIC_GOOGLE_AUTH_ENABLED', 'false')
    await updatePlatformSettings({ googleSignIn: true }, ACTOR)
    expect(await googleSignInEnabled()).toBe(true)
  })

  it('phone codes: refused without Twilio (nothing written); with Twilio on, and off again once its keys are gone', async () => {
    for (const key of ['TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_FROM']) vi.stubEnv(key, '')
    await expect(updatePlatformSettings({ phoneVerification: true }, ACTOR)).rejects.toBeInstanceOf(PlatformSettingRefused)
    expect((await getPlatformSettingsNow()).phoneVerification).toBe(false)
    expect(await log()).toEqual([])
    vi.stubEnv('TWILIO_ACCOUNT_SID', 'AC_test')
    vi.stubEnv('TWILIO_AUTH_TOKEN', 'token_test')
    vi.stubEnv('TWILIO_FROM', '+15005550006')
    expect(await phoneVerificationEnabled()).toBe(false)
    await updatePlatformSettings({ phoneVerification: true }, ACTOR)
    expect(await phoneVerificationEnabled({ fresh: true })).toBe(true)
    vi.stubEnv('TWILIO_AUTH_TOKEN', '')
    expect(await phoneVerificationEnabled({ fresh: true })).toBe(false)
    // Turning it off never needs Twilio
    await updatePlatformSettings({ phoneVerification: false }, ACTOR)
    expect(await log()).toEqual([{ phone_verification: { from: false, to: true } }, { phone_verification: { from: true, to: false } }])
  })
})

describe('refusals write nothing', () => {
  it('a bad address, a list too long, a blank name, an unknown key', async () => {
    for (const patch of [{ supportEmail: 'nope' }, { contactInbox: null }, { alertEmails: Array.from({ length: 11 }, (_, i) => `p${i}@example.com`) }, { leadAssignees: ['  '] }, { googleSignIn: 'yes' }, { inbox: 'a@example.com' }]) {
      await expect(updatePlatformSettings(patch, ACTOR)).rejects.toThrow()
    }
    expect(await log()).toEqual([])
  })

  it('the table refuses what zod would, even from the service role', async () => {
    for (const patch of [{ contact_inbox: 'Mixed@Example.com' }, { support_email: 'nope' }, { alert_emails: ['a@example.com', 'a@example.com'] }, { alert_emails: ['A@example.com'] }, { lead_assignees: [' Ana'] }]) {
      expect((await admin.rpc('update_platform_settings', { p_patch: patch, p_actor: ACTOR })).error?.code).toBe('23514')
    }
    expect(await log()).toEqual([])
    expect(await getPlatformSettingsNow()).toEqual(original)
  })
})

describe('who can reach them', () => {
  it('a business owner and a visitor can neither read nor change them', async () => {
    const { client } = await userClient(SEED.ownerEmail)
    for (const c of [client, anonClient()]) {
      expect((await c.from('platform_settings').select('contact_inbox, alert_emails')).data ?? []).toEqual([])
      await c.from('platform_settings').update({ contact_inbox: 'owner@example.com', phone_verification: true }).eq('id', true)
      expect((await c.rpc('update_platform_settings', { p_patch: { contact_inbox: 'owner@example.com' }, p_actor: 'me' })).error).not.toBeNull()
    }
    expect(await getPlatformSettingsNow()).toEqual(original)
  })
})
