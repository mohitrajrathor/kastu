import type { AuthResponse, Topic, User } from '../types'
import { API_URL } from './config'

const TOKEN_KEY = 'kastu_token'

export function getToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY)
  } catch {
    return null
  }
}

export function setToken(token: string) {
  localStorage.setItem(TOKEN_KEY, token)
}

export function clearToken() {
  localStorage.removeItem(TOKEN_KEY)
}

async function readError(res: Response, fallback: string): Promise<Error> {
  const data: unknown = await res.json().catch(() => null)
  if (data && typeof data === 'object' && 'detail' in data) {
    const detail = (data as { detail: unknown }).detail
    if (typeof detail === 'string') return new Error(detail)
  }
  return new Error(fallback)
}

async function postAuth(path: string, email: string, password: string, fallback: string): Promise<AuthResponse> {
  let res: Response
  try {
    res = await fetch(`${API_URL}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    })
  } catch {
    throw new Error("We couldn't reach kastu. Check your connection and try again.")
  }
  if (!res.ok) throw await readError(res, fallback)
  return (await res.json()) as AuthResponse
}

export function registerUser(email: string, password: string): Promise<AuthResponse> {
  return postAuth('/api/auth/register', email, password, 'Registration failed')
}

export function loginUser(email: string, password: string): Promise<AuthResponse> {
  return postAuth('/api/auth/login', email, password, 'Invalid email or password')
}

export async function fetchCurrentUser(): Promise<User> {
  const token = getToken()
  if (!token) throw new Error('No token found')
  const res = await fetch(`${API_URL}/api/auth/me`, {
    headers: { Authorization: `Bearer ${token}` },
  })
  if (!res.ok) throw new Error('Unauthorized')
  return (await res.json()) as User
}

export async function logoutUser(): Promise<void> {
  const token = getToken()
  if (!token) return
  await fetch(`${API_URL}/api/auth/logout`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
  }).catch(() => undefined)
}

export async function fetchTopics(): Promise<Topic[]> {
  const res = await fetch(`${API_URL}/api/topics`)
  if (!res.ok) throw new Error('Failed to load topics')
  return (await res.json()) as Topic[]
}
