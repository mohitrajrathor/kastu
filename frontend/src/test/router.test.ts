import { afterEach, describe, expect, it } from 'vitest'
import { matchPath, matchRoutes, navigate } from '../lib/router'

describe('router path matching', () => {
  afterEach(() => window.history.replaceState(null, '', '/'))

  it('matches static paths and ignores trailing slashes and query strings', () => {
    expect(matchPath('/', '/')).toEqual({})
    expect(matchPath('/review', '/review/')).toEqual({})
    expect(matchPath('/review', '/review?x=1')).toEqual({})
    expect(matchPath('/review', '/reviews')).toBeNull()
    expect(matchPath('/', '/review')).toBeNull()
  })

  it('extracts and decodes params', () => {
    expect(matchPath('/practice/:id', '/practice/abc-123')).toEqual({ id: 'abc-123' })
    expect(matchPath('/lessons/:id', '/lessons/making%20a%20case')).toEqual({ id: 'making a case' })
    expect(matchPath('/a/:x/b/:y', '/a/1/b/2')).toEqual({ x: '1', y: '2' })
  })

  it('requires the same number of segments', () => {
    expect(matchPath('/practice/:id', '/practice')).toBeNull()
    expect(matchPath('/practice/:id', '/practice/a/b')).toBeNull()
    expect(matchPath('/games', '/games/word-sprint')).toBeNull()
  })

  it('supports a trailing wildcard', () => {
    expect(matchPath('/docs/*', '/docs/a/b')).toEqual({ '*': 'a/b' })
  })

  it('picks the first matching route', () => {
    const routes = [{ path: '/games' }, { path: '/games/word-sprint' }, { path: '/scenarios/:id' }] as const
    expect(matchRoutes(routes, '/games/word-sprint')?.route.path).toBe('/games/word-sprint')
    expect(matchRoutes(routes, '/scenarios/interview')?.params).toEqual({ id: 'interview' })
    expect(matchRoutes(routes, '/nope')).toBeNull()
  })

  it('navigate pushes history, and replace swaps the entry', () => {
    const before = window.history.length
    navigate('/feed')
    expect(window.location.pathname).toBe('/feed')
    expect(window.history.length).toBe(before + 1)
    navigate('/review', { replace: true })
    expect(window.location.pathname).toBe('/review')
    expect(window.history.length).toBe(before + 1)
  })
})
