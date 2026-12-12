/** Sends a JSON PATCH to an operator API route; throws if the server didn't accept it. */
export async function patchJson(url: string, body: Record<string, unknown>): Promise<void> {
  const res = await fetch(url, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!res.ok) throw new Error(`PATCH ${url} failed with ${res.status}`)
}
