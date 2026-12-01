import { describe, expect, it } from '@jest/globals';
import { UndoStack } from '../src/utils/undoStack';

describe('UndoStack', () => {
  it('starts with initial state and empty history', () => {
    const stack = new UndoStack<string>('initial');
    expect(stack.current).toBe('initial');
    expect(stack.canUndo).toBe(false);
    expect(stack.canRedo).toBe(false);
    expect(stack.undoCount).toBe(0);
    expect(stack.redoCount).toBe(0);
  });

  it('pushes new states and allows undo/redo', () => {
    const stack = new UndoStack<number>(1);
    stack.push(2);
    stack.push(3);

    expect(stack.current).toBe(3);
    expect(stack.canUndo).toBe(true);
    expect(stack.canRedo).toBe(false);

    expect(stack.undo()).toBe(2);
    expect(stack.current).toBe(2);
    expect(stack.canRedo).toBe(true);

    expect(stack.undo()).toBe(1);
    expect(stack.current).toBe(1);
    expect(stack.canUndo).toBe(false);

    expect(stack.undo()).toBeNull();

    expect(stack.redo()).toBe(2);
    expect(stack.current).toBe(2);

    expect(stack.redo()).toBe(3);
    expect(stack.current).toBe(3);
    expect(stack.canRedo).toBe(false);
  });

  it('clears redo history when new state is pushed after undo', () => {
    const stack = new UndoStack<string>('a');
    stack.push('b');
    stack.push('c');
    stack.undo(); // back to b
    expect(stack.canRedo).toBe(true);

    stack.push('d'); // new branch
    expect(stack.current).toBe('d');
    expect(stack.canRedo).toBe(false);
    expect(stack.redo()).toBeNull();

    expect(stack.undo()).toBe('b');
    expect(stack.undo()).toBe('a');
  });

  it('respects maximum capacity by dropping oldest states', () => {
    const stack = new UndoStack<number>(0, 3);
    stack.push(1);
    stack.push(2);
    stack.push(3);
    stack.push(4); // exceeds capacity 3

    expect(stack.undoCount).toBe(3);
    expect(stack.undo()).toBe(3);
    expect(stack.undo()).toBe(2);
    expect(stack.undo()).toBe(1);
    expect(stack.canUndo).toBe(false); // 0 was dropped
  });

  it('resets cleanly with clear()', () => {
    const stack = new UndoStack<string>('a');
    stack.push('b');
    stack.push('c');
    stack.clear('x');

    expect(stack.current).toBe('x');
    expect(stack.canUndo).toBe(false);
    expect(stack.canRedo).toBe(false);
  });
});
