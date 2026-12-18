export interface BufferedCommand<TEngine> {
  key?: string;
  run: (engine: TEngine) => void;
}

/**
 * Buffers pre-initialization engine commands and Colyseus snapshots while
 * the dynamic EngineManager chunk is loading, then replays them in order
 * once the engine instance is ready.
 */
export class EngineCommandBuffer<TEngine> {
  private engine: TEngine | null = null;
  private queue: BufferedCommand<TEngine>[] = [];

  public isAttached(): boolean {
    return this.engine !== null;
  }

  public pendingCount(): number {
    return this.queue.length;
  }

  public dispatch(run: (engine: TEngine) => void, coalesceKey?: string): void {
    if (this.engine) {
      run(this.engine);
      return;
    }

    if (coalesceKey) {
      const existingIdx = this.queue.findIndex((item) => item.key === coalesceKey);
      if (existingIdx !== -1) {
        this.queue.splice(existingIdx, 1);
      }
    }
    this.queue.push({ key: coalesceKey, run });
  }

  public attach(engine: TEngine): number {
    this.engine = engine;
    if (this.queue.length === 0) {
      return 0;
    }
    const pending = this.queue;
    this.queue = [];
    for (let i = 0; i < pending.length; i++) {
      pending[i].run(engine);
    }
    return pending.length;
  }

  public detach(): void {
    this.engine = null;
    this.queue = [];
  }
}
