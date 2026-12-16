import assert from 'node:assert/strict'
import { after, afterEach, test } from 'node:test'
import { dom } from './helpers/browser-dom.ts'
import { browserSvelteLoader } from './helpers/browser-svelte-loader.ts'

const { mount, unmount, tick } = await import('svelte')
const { createAgent } = await import('@ui-sdk/svelte/agent')
const { Pagination } = await import('../src/lib/pagination.ts')
const agent = createAgent()
let component: ReturnType<typeof mount>

async function setup(
  count: number | null,
  page = 0,
  hasNext = false,
  disabled = false
) {
  const changes: number[] = []
  component = mount(Pagination, {
    target: document.body,
    props: {
      'aria-label': 'Image pages',
      count,
      page,
      perPage: 20,
      hasNext,
      disabled,
      onPageChange: (page: number) => changes.push(page)
    }
  })
  await tick()
  return changes
}

function control(label: string) {
  const element = document.querySelector<HTMLButtonElement>(
    `button[aria-label="${label}"]`
  )
  assert.ok(element, label)
  return element
}

afterEach(async () => {
  await unmount(component)
  document.body.replaceChildren()
})

after(() => {
  browserSvelteLoader.deregister()
  dom.window.close()
})

test('the agent can advance a named pager and report a zero-based index', async () => {
  const changes = await setup(41)
  const pager = agent.snapshot().find((item) => item.component === 'pagination')
  assert.equal(pager?.label, 'Image pages')
  assert.equal(control('Previous').getAttribute('aria-disabled'), 'true')
  assert.equal(control('Page 1').getAttribute('aria-current'), 'page')
  const result = await agent.act({
    steps: [{ ref: 'Image pages', action: 'next' }]
  })
  assert.ok(result.ok, result.error?.message)
  await tick()
  assert.deepEqual(changes, [1])
  assert.equal(control('Page 2').getAttribute('aria-current'), 'page')
})

test('moving the range keeps the new page focused and disables the final step', async () => {
  const changes = await setup(241, 5)
  const target = control('Page 7')
  target.focus()
  target.click()
  await tick()
  assert.equal(document.activeElement, target)
  assert.equal(target.getAttribute('aria-current'), 'page')
  control('Page 13').click()
  await tick()
  assert.equal(control('Next').getAttribute('aria-disabled'), 'true')
  control('Next').click()
  await tick()
  assert.deepEqual(changes, [6, 12])
})

test('uses named, icon-only arrows around numbered pages', async () => {
  const changes = await setup(100, 1)
  for (const label of ['Previous', 'Next']) {
    const button = control(label)
    assert.equal(button.textContent.trim(), '')
    assert.ok(button.querySelector('svg[aria-hidden="true"]'))
  }
  control('Previous').click()
  await tick()
  assert.equal(control('Page 1').getAttribute('aria-current'), 'page')
  assert.deepEqual(changes, [0])
})

for (const count of [0, 20]) {
  test(`keeps both arrows disabled for ${count} items on a single page`, async () => {
    await setup(count)
    assert.equal(document.querySelectorAll('button').length, 3)
    assert.equal(control('Page 1').getAttribute('aria-current'), 'page')
    assert.equal(control('Previous').getAttribute('aria-disabled'), 'true')
    assert.equal(control('Next').getAttribute('aria-disabled'), 'true')
  })
}

test('a cursor page only offers adjacent steps and the current page', async () => {
  const changes = await setup(null, 2)
  assert.equal(document.querySelectorAll('button').length, 3)
  assert.equal(control('Page 3').getAttribute('aria-current'), 'page')
  assert.equal(control('Next').getAttribute('aria-disabled'), 'true')
  control('Previous').click()
  await tick()
  assert.deepEqual(changes, [1])
})

test('a cursor can advance without a total', async () => {
  const changes = await setup(null, 0, true)
  control('Next').click()
  await tick()
  assert.deepEqual(changes, [1])
})

test('disabling pagination prevents changes while navigating', async () => {
  const changes = await setup(100, 1, false, true)
  control('Next').click()
  control('Page 1').click()
  await tick()
  assert.deepEqual(changes, [])
})
