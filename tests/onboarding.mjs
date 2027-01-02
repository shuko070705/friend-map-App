import assert from 'node:assert/strict'
import { test } from 'node:test'
import { postedSpotCount, readStep, rememberStep } from '../lib/onboarding.ts'

test('only distinct spot IDs with my posts count, including private posts', () => {
  const mine = { friendId: 'me' }
  const theirs = { friendId: 'other', companions: ['me'] }
  const spot = { id: 'one', posts: [theirs], wantedBy: ['me'] }
  assert.equal(postedSpotCount([spot], 'me'), 0)
  const first = { ...spot, posts: [theirs, mine, mine] }
  assert.equal(postedSpotCount([first, first], 'me'), 1)
  const four = [first, ...['two', 'three', 'four'].map(id => ({ id, posts: [mine] }))]
  assert.equal(postedSpotCount(four, 'me'), 4)
  assert.equal(postedSpotCount(four, 'other'), 1)
})

test('guide, optional posts and completion are scoped to the current account', () => {
  const store = new Map()
  const storage = { getItem: key => store.get(key), setItem: (key, value) => store.set(key, value) }
  Object.defineProperty(globalThis, 'localStorage', { value: storage, configurable: true })
  for (const step of [1, 2, 3, 4, 5, 'post', 'done']) {
    rememberStep('first', step)
    assert.equal(readStep('first'), step)
    assert.equal(readStep('second'), 'profile')
  }
  assert.deepEqual([...store.values()], ['done'])
})

test('blocked localStorage never prevents reading or advancing the guide', () => {
  Object.defineProperty(globalThis, 'localStorage', { get() { throw Error('blocked') }, configurable: true })
  assert.equal(readStep('first'), 'profile')
  assert.doesNotThrow(() => rememberStep('first', 'done'))
})
