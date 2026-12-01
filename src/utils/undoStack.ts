/**
 * Generic fixed-capacity undo/redo stack for edit sessions (signatures, annotations, etc.).
 * Pure TypeScript (no React or Expo imports), unit-tested in Node.
 */
export class UndoStack<T> {
  private past: T[] = [];
  private future: T[] = [];
  private present: T;

  constructor(initial: T, private readonly maxCapacity = 50) {
    this.present = initial;
  }

  get current(): T {
    return this.present;
  }

  get canUndo(): boolean {
    return this.past.length > 0;
  }

  get canRedo(): boolean {
    return this.future.length > 0;
  }

  get undoCount(): number {
    return this.past.length;
  }

  get redoCount(): number {
    return this.future.length;
  }

  push(next: T): void {
    this.past.push(this.present);
    if (this.past.length > this.maxCapacity) {
      this.past.shift();
    }
    this.present = next;
    this.future = [];
  }

  undo(): T | null {
    if (!this.canUndo) return null;
    const previous = this.past.pop()!;
    this.future.push(this.present);
    this.present = previous;
    return this.present;
  }

  redo(): T | null {
    if (!this.canRedo) return null;
    const next = this.future.pop()!;
    this.past.push(this.present);
    this.present = next;
    return this.present;
  }

  clear(newInitial?: T): void {
    if (newInitial !== undefined) {
      this.present = newInitial;
    }
    this.past = [];
    this.future = [];
  }
}
