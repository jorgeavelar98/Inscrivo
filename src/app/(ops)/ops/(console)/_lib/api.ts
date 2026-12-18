/** Sends a JSON PATCH to an operator API route; throws if the server didn't accept it. */
export async function patchJson(url: string, body: Record<string, unknown>): Promise<void> {
  const res = await fetch(url, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!res.ok) throw new Error(`PATCH ${url} failed with ${res.status}`)
}

/** Sends a JSON request to an operator API route; the error is what the route said, so the operator sees why. */
export async function sendJson(method: 'POST' | 'PATCH', url: string, body: Record<string, unknown>): Promise<void> {
  const res = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  if (res.ok) return
  const said = (await res.json().catch(() => null)) as { error?: string } | null
  throw new Error(said?.error ?? `${method} ${url} failed with ${res.status}`)
}
