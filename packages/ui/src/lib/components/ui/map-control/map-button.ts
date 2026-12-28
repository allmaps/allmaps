export const mapButtonClass = [
  'inline-flex h-8 min-w-8 shrink-0 items-center justify-center gap-2 rounded-full border-0 bg-transparent px-1 text-sm font-medium text-gray-900 no-underline pointer-coarse:h-11 pointer-coarse:min-w-11',
  '[&_svg]:pointer-events-none [&_svg]:size-[22px] pointer-coarse:[&_svg]:size-[26px] [&_svg]:shrink-0',
  'cursor-pointer motion-safe:transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring',
  'not-disabled:not-aria-disabled:hover:bg-pink/10 not-disabled:not-aria-disabled:hover:text-pink',
  'aria-pressed:bg-pink/10 aria-pressed:text-pink aria-expanded:bg-pink/10 aria-expanded:text-pink',
  'disabled:cursor-not-allowed disabled:text-gray aria-disabled:cursor-not-allowed aria-disabled:text-gray'
].join(' ')
