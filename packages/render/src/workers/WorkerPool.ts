import { wrap as comlinkWrap, releaseProxy } from 'comlink'

import type { Remote } from 'comlink'

export class WorkerPool<T> {
  private workers: Worker[] = []
  private wrapped: Remote<T>[] = []
  #outstanding: number[] = []
  #destroyed = false

  constructor(WorkerCtor: new () => Worker, size: number) {
    for (let i = 0; i < size; i++) {
      const worker = new WorkerCtor()
      this.workers.push(worker)
      this.wrapped.push(comlinkWrap<T>(worker))
      this.#outstanding.push(0)
    }
  }

  acquire(): { worker: Remote<T>; index: number } {
    if (this.#destroyed) {
      throw new Error('WorkerPool destroyed')
    }
    let minIndex = 0
    for (let i = 1; i < this.#outstanding.length; i++) {
      if (this.#outstanding[i] < this.#outstanding[minIndex]) minIndex = i
    }
    this.#outstanding[minIndex]++
    return { worker: this.wrapped[minIndex], index: minIndex }
  }

  release(index: number) {
    if (this.#destroyed) {
      return
    }
    this.#outstanding[index] = Math.max(0, this.#outstanding[index] - 1)
  }

  destroy() {
    if (this.#destroyed) {
      return
    }
    this.#destroyed = true
    // Closes comlink's message-port listeners
    this.wrapped.forEach((remote) => remote[releaseProxy]())
    this.workers.forEach((worker) => worker.terminate())
    this.workers = []
    this.wrapped = []
    this.#outstanding = []
  }
}
