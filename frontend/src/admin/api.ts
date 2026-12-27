import type { AdminOverview } from '../types/admin'
import { getToken } from '../lib/api'
import { API_URL } from '../lib/config'

/** Error carrying the HTTP status so callers can tell 401/403 from outages. */
export class ApiError extends Error {
  status: number
  constructor(message: string, status: number) {
    super(message)
    this.name = 'ApiError'
    this.status = status
  }
}

export async function fetchAdminOverview(days: number, signal?: AbortSignal): Promise<AdminOverview> {
  const token = getToken()
  if (!token) throw new ApiError('Not signed in', 401)
  let res: Response
  try {
    res = await fetch(`${API_URL}/api/admin/overview?days=${encodeURIComponent(days)}`, {
      headers: { Authorization: `Bearer ${token}` },
      signal,
    })
  } catch (err) {
    if (signal?.aborted) throw err
    throw new ApiError("We couldn't reach the kastu API.", 0)
  }
  if (!res.ok) {
    const body: unknown = await res.json().catch(() => null)
    const detail = body && typeof body === 'object' && 'detail' in body ? (body as { detail: unknown }).detail : null
    throw new ApiError(typeof detail === 'string' ? detail : `Request failed (${res.status})`, res.status)
  }
  return (await res.json()) as AdminOverview
}
