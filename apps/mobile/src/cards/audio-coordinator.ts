export class AudioCoordinator {
  private current: { id: symbol; stop: () => void } | null = null;
  start(id: symbol, stop: () => void) {
    this.stop();
    this.current = { id, stop };
  }
  stop(id?: symbol) {
    if (this.current && (!id || this.current.id === id)) {
      const old = this.current;
      this.current = null;
      old.stop();
    }
  }
}
export const cardAudio = new AudioCoordinator();
