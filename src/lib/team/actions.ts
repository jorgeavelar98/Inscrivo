'use server'

import { supportEmail } from '@/lib/platform/settings'
import { z } from 'zod'
import { requireBusinessAccess, type BusinessContext } from '@/lib/auth/access'
import { getUser } from '@/lib/auth/session'
import { ActionError, parseInput, runAction } from '@/lib/actions'
import { actorOf, recordActivity } from '@/lib/activity'
import { createAdminClient } from '@/lib/supabase/admin'
import { appUrl, PLATFORM } from '@/lib/brand'
import { messages } from '@/lib/i18n/messages'
import { fmt } from '@/lib/i18n/locale'
import { mediaUrl } from '@/lib/media'
import { renderEmail } from '@/lib/email/render'
import { sendEmail } from '@/lib/email/send'
import { ROLES, type Role } from '@/lib/rbac'
import { generateToken, hashToken, isWellFormedToken } from '@/lib/tokens'
import { getTeam } from './data'
import { INVITE_TTL_DAYS, assignableRoles, inviteExpiry, isAcceptOutcome, teamChangeProblem, type TeamActor, type TeamChange } from './rules'

/**
 * Team management: invites, role changes and removal. Every action checks `team:manage` and the
 * pure rules in ./rules.ts. Membership rows are written with the service role (RLS gives members
 * read access only; see migration 20261212000100_tenancy.sql) and logged to business_activity.
 * Nothing here touches a tenant site's public data, so no cache is expired.
 */

const businessId = z.string().uuid()
const role = z.enum(ROLES)

function teamActor(ctx: BusinessContext): TeamActor {
  return { userId: ctx.user.id, role: ctx.role, via: ctx.via }
}

/** Creates an invite, emails it in the business's language and returns the link (shown once). */
async function issueInvite(ctx: BusinessContext, email: string, inviteRole: Role): Promise<{ url: string; emailed: boolean }> {
  const admin = createAdminClient()
  const { business } = ctx
  // One live invite per person: a new one replaces the old link
  const { error: revokeError } = await admin
    .from('member_invites')
    .update({ revoked_at: new Date().toISOString() })
    .eq('business_id', business.id)
    .eq('email', email)
    .is('accepted_at', null)
    .is('revoked_at', null)
  if (revokeError) throw new Error(`revoke previous invite: ${revokeError.message}`)

  const token = generateToken()
  const { error } = await admin.from('member_invites').insert({
    business_id: business.id,
    email,
    role: inviteRole,
    token_hash: hashToken(token),
    invited_by: ctx.user.id,
    expires_at: inviteExpiry().toISOString(),
  })
  if (error) throw new Error(`create invite: ${error.message}`)

  const url = appUrl(`/invite/${token}`)
  const m = messages[business.locale]
  const inviter =
    ctx.via === 'operator'
      ? fmt(m.invite.platformTeam, { platform: PLATFORM.name })
      : ((ctx.user.user_metadata?.full_name as string | undefined) ?? ctx.user.email ?? business.name)
  const vars = { business: business.name, role: m.roles[inviteRole], inviter, days: INVITE_TTL_DAYS, platform: PLATFORM.name }
  const { html, text } = renderEmail(
    { name: business.name, logoUrl: mediaUrl(business.brand.logo), color: business.brand.palette.primary },
    {
      preheader: fmt(m.invite.emailBody, vars),
      heading: fmt(m.invite.emailHeading, vars),
      paragraphs: [fmt(m.invite.emailBody, vars), m.roleHints[inviteRole]],
      cta: { label: m.invite.accept, url },
      note: fmt(m.invite.emailNote, vars),
      footer: fmt(m.invite.emailFooter, vars),
    },
  )
  const { sent } = await sendEmail({
    to: email,
    subject: fmt(m.invite.emailSubject, vars),
    html,
    text,
    businessName: business.name,
    // An operator's invite often goes to the business's own contact address, so replies go to support
    // An invite the person waits on never fails over its reply-to: the brand's address stands in
    replyTo: ctx.via === 'member' ? ctx.user.email : await supportEmail().catch((error: unknown) => (console.error('[invite] support email', error), PLATFORM.email.support)),
  })
  await recordActivity(business.id, actorOf(ctx), 'team.invite', { email, role: inviteRole, emailed: sent })
  return { url, emailed: sent }
}

const inviteSchema = z.object({ businessId, email: z.string().trim().toLowerCase().email().max(200), role })

export async function inviteMember(input: unknown) {
  return runAction(async () => {
    const data = parseInput(inviteSchema, input)
    const ctx = await requireBusinessAccess(data.businessId, 'team:manage')
    if (!assignableRoles(teamActor(ctx)).includes(data.role)) throw new ActionError('forbidden')
    const team = await getTeam(ctx.db, ctx.business.id)
    if (team.members.some((mb) => mb.email.toLowerCase() === data.email)) throw new ActionError('conflict', 'Already on the team')
    // Re-inviting replaces the open invite, so it must be one this actor could revoke
    const replaced = team.invites.find((inv) => inv.email.toLowerCase() === data.email)
    if (replaced && !assignableRoles(teamActor(ctx)).includes(replaced.role)) throw new ActionError('forbidden')
    return issueInvite(ctx, data.email, data.role)
  })
}

const inviteRefSchema = z.object({ businessId, inviteId: z.string().uuid() })

async function openInvite(ctx: BusinessContext, inviteId: string) {
  const { data } = await ctx.db
    .from('member_invites')
    .select('id, email, role, accepted_at, revoked_at')
    .eq('id', inviteId)
    .eq('business_id', ctx.business.id)
    .maybeSingle()
  if (!data || data.accepted_at || data.revoked_at) throw new ActionError('not_found')
  return data
}

/** A fresh link (and email) for an open or expired invite; the old link stops working. */
export async function renewInvite(input: unknown) {
  return runAction(async () => {
    const data = parseInput(inviteRefSchema, input)
    const ctx = await requireBusinessAccess(data.businessId, 'team:manage')
    const invite = await openInvite(ctx, data.inviteId)
    const inviteRole = role.parse(invite.role)
    if (!assignableRoles(teamActor(ctx)).includes(inviteRole)) throw new ActionError('forbidden')
    return issueInvite(ctx, invite.email, inviteRole)
  })
}

export async function revokeInvite(input: unknown) {
  return runAction(async () => {
    const data = parseInput(inviteRefSchema, input)
    const ctx = await requireBusinessAccess(data.businessId, 'team:manage')
    const invite = await openInvite(ctx, data.inviteId)
    if (!assignableRoles(teamActor(ctx)).includes(role.parse(invite.role))) throw new ActionError('forbidden')
    const { error } = await createAdminClient().from('member_invites').update({ revoked_at: new Date().toISOString() }).eq('id', invite.id)
    if (error) throw new Error(`revoke invite: ${error.message}`)
    await recordActivity(ctx.business.id, actorOf(ctx), 'team.revoke', { email: invite.email })
    return null
  })
}

/**
 * Applies a role change (or removal, when role is null) in one locked database step that re-checks
 * the last owner, so concurrent changes can't leave the business without one.
 */
async function updateMember(ctx: BusinessContext, userId: string, newRole: Role | null) {
  const { data: outcome, error } = await createAdminClient().rpc('update_team_member', {
    p_business_id: ctx.business.id,
    p_user_id: userId,
    p_role: newRole as string,
  })
  if (error) throw new Error(`update member: ${error.message}`)
  if (outcome === 'last_owner') throw new ActionError('last_owner')
  if (outcome !== 'ok') throw new ActionError('not_found')
}

/** Loads the target member and applies the team rules; returns null when there's nothing to do. */
async function checkChange(ctx: BusinessContext, userId: string, change: TeamChange) {
  const team = await getTeam(ctx.db, ctx.business.id)
  const target = team.members.find((mb) => mb.userId === userId)
  if (!target) throw new ActionError('not_found')
  const owners = team.members.filter((mb) => mb.role === 'owner').length
  const problem = teamChangeProblem(teamActor(ctx), target, change, owners)
  if (problem === 'unchanged') return null
  if (problem === 'last_owner') throw new ActionError('last_owner')
  if (problem) throw new ActionError('forbidden', problem)
  return target
}

const memberRefSchema = z.object({ businessId, userId: z.string().uuid() })

export async function changeMemberRole(input: unknown) {
  return runAction(async () => {
    const data = parseInput(memberRefSchema.extend({ role }), input)
    const ctx = await requireBusinessAccess(data.businessId, 'team:manage')
    const target = await checkChange(ctx, data.userId, { kind: 'role', role: data.role })
    if (!target) return null
    await updateMember(ctx, data.userId, data.role)
    await recordActivity(ctx.business.id, actorOf(ctx), 'team.role', { email: target.email, from: target.role, to: data.role })
    return null
  })
}

export async function removeMember(input: unknown) {
  return runAction(async () => {
    const data = parseInput(memberRefSchema, input)
    const ctx = await requireBusinessAccess(data.businessId, 'team:manage')
    const target = await checkChange(ctx, data.userId, { kind: 'remove' })
    if (!target) return null
    await updateMember(ctx, data.userId, null)
    await recordActivity(ctx.business.id, actorOf(ctx), 'team.remove', { email: target.email, role: target.role })
    return null
  })
}

/**
 * Accepts an invite for the signed-in user, whose email must match it. The membership is created
 * by public.accept_member_invite in one locked step. Returns the business slug to open.
 */
export async function acceptInvite(input: unknown) {
  return runAction(async () => {
    const { token } = parseInput(z.object({ token: z.string() }), input)
    const user = await getUser()
    if (!user) throw new ActionError('unauthenticated')
    if (!isWellFormedToken(token)) throw new ActionError('invite_unavailable')
    const admin = createAdminClient()
    const { data, error } = await admin.rpc('accept_member_invite', { p_token_hash: hashToken(token), p_user_id: user.id })
    if (error) throw new Error(`accept invite: ${error.message}`)
    const row = data?.[0]
    const outcome = isAcceptOutcome(row?.outcome) ? row.outcome : 'invalid'
    if (outcome === 'wrong_email') throw new ActionError('wrong_account')
    if (outcome !== 'ok' || !row?.business_id) throw new ActionError('invite_unavailable')
    const { data: business } = await admin.from('businesses').select('slug').eq('id', row.business_id).single()
    if (!business) throw new ActionError('not_found')
    await recordActivity(row.business_id, { userId: user.id, email: user.email ?? null, via: 'member' }, 'team.join', { role: row.role })
    return { slug: business.slug }
  })
}
