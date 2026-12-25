import assert from 'node:assert/strict'
import { after, afterEach, test } from 'node:test'
import { dom } from './helpers/browser-dom.ts'
import { browserSvelteLoader } from './helpers/browser-svelte-loader.ts'

const { mount, unmount, tick } = await import('svelte')
const { createAgent } = await import('@ui-sdk/svelte/agent')
const { DatePicker } = await import('../src/lib/date-picker.ts')
let component: ReturnType<typeof mount>

async function setup(value = '') {
  const form = document.createElement('form')
  document.body.append(form)
  const changes: string[] = []
  component = mount(DatePicker, {
    target: form,
    props: {
      'aria-label': 'From',
      name: 'from',
      value,
      required: true,
      locale: 'en-GB',
      onValueChange: (date: string) => changes.push(date)
    }
  })
  await tick()
  const input = form.querySelector<HTMLInputElement>(
    '[data-slot="date-picker-input"]'
  )!
  const submitted = () => new dom.window.FormData(form).get('from')
  return { form, input, changes, submitted }
}

afterEach(async () => {
  await unmount(component)
  document.body.replaceChildren()
})

after(() => {
  browserSvelteLoader.deregister()
  dom.window.close()
})

test('the named picker displays local dates and submits ISO dates', async () => {
  const { form, input, changes, submitted } = await setup()
  assert.equal(form.checkValidity(), false)
  const result = await createAgent().act({
    steps: [{ ref: 'From', action: 'setValue', args: ['2026-11-25'] }]
  })
  assert.ok(result.ok, result.error?.message)
  await tick()
  assert.equal(input.value, '25/11/2026')
  assert.equal(form.checkValidity(), true)
  assert.equal(submitted(), '2026-11-25')
  assert.deepEqual(changes, ['2026-11-25'])
})

test('picking a day updates the form and closes the calendar', async () => {
  const { form, input, changes, submitted } = await setup('2026-11-01')
  const trigger = form.querySelector<HTMLButtonElement>(
    '[data-slot="date-picker-trigger"]'
  )!
  trigger.click()
  await tick()
  assert.equal(trigger.getAttribute('aria-expanded'), 'true')
  const day = document.querySelector<HTMLElement>('[data-value="2026-11-12"]')!
  day.click()
  await tick()
  assert.equal(trigger.getAttribute('aria-expanded'), 'false')
  assert.equal(input.value, '12/11/2026')
  assert.equal(submitted(), '2026-11-12')
  assert.deepEqual(changes, ['2026-11-12'])
})

test('typed dates are validated and committed from the keyboard', async () => {
  const { form, input, submitted } = await setup('2026-11-01')
  input.focus()
  for (const date of ['31/11/2026', '30/11/2026']) {
    input.value = date
    input.dispatchEvent(new Event('input', { bubbles: true }))
    input.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })
    )
    await tick()
    assert.equal(form.checkValidity(), date === '30/11/2026')
  }
  assert.equal(submitted(), '2026-11-30')
})

test('changing the year and month waits for a day before committing', async () => {
  const { form, input, changes, submitted } = await setup('2026-11-25')
  form
    .querySelector<HTMLButtonElement>('[data-slot="date-picker-trigger"]')!
    .click()
  await tick()
  const month = document.querySelector<HTMLSelectElement>(
    '[data-slot="calendar-month-select"]'
  )!
  const year = document.querySelector<HTMLSelectElement>(
    '[data-slot="calendar-year-select"]'
  )!
  assert.equal(year.value, '2026')
  assert.equal(month.value, '11')

  year.value = '2024'
  year.dispatchEvent(new Event('change', { bubbles: true }))
  await tick()
  month.value = '2'
  month.dispatchEvent(new Event('change', { bubbles: true }))
  await tick()

  assert.equal(input.value, '25/11/2026')
  assert.equal(submitted(), '2026-11-25')
  assert.deepEqual(changes, [])

  document.querySelector<HTMLElement>('[data-value="2024-02-29"]')!.click()
  await tick()
  assert.equal(input.value, '29/02/2024')
  assert.equal(submitted(), '2024-02-29')
  assert.deepEqual(changes, ['2024-02-29'])
})
