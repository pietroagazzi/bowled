/** Named assets of one kind, kept in a plain record that stays public and writable. */
export interface Registry<T> {
  /** Own entries only: names come from markup, where `toString` is a name like any other. */
  get(name: string): T | undefined;
  /** Adds or overrides. The returned function takes this addition back, in any order; a direct write wins over it. */
  add(name: string, value: T): () => void;
  names(): string[];
  /** Called with the name after `add` and after its undo. Direct writes to the record are not seen. */
  subscribe(listener: (name: string) => void): () => void;
}

const anywhere = new Set<() => void>();

/** Calls back after any registry changes, so that what is on screen can be drawn again. */
export function onAssetChange(listener: () => void): () => void {
  anywhere.add(listener);
  return () => void anywhere.delete(listener);
}

export function registry<T>(table: Record<string, T>): Registry<T> {
  const listeners = new Set<(name: string) => void>();
  const changed = (name: string) => {
    for (const l of listeners) l(name);
    for (const l of anywhere) l();
  };
  // what each addition of a name put there, oldest first, over what the name held before them
  const history = new Map<string, { under?: { value: T }; layers: { value: T }[] }>();
  const holds = (name: string, value: T) => Object.hasOwn(table, name) && table[name] === value;
  return {
    get: (name) => (Object.hasOwn(table, name) ? table[name] : undefined),
    add(name, value) {
      let past = history.get(name);
      // a direct write since the last addition starts over
      if (!past || !holds(name, past.layers.at(-1)!.value))
        history.set(
          name,
          (past = { under: Object.hasOwn(table, name) ? { value: table[name] } : undefined, layers: [] }),
        );
      const { under, layers } = past,
        layer = { value };
      layers.push(layer);
      table[name] = value;
      changed(name);
      return () => {
        const i = layers.indexOf(layer);
        if (i < 0 || history.get(name) !== past || !holds(name, layers.at(-1)!.value)) return;
        const top = i === layers.length - 1;
        layers.splice(i, 1);
        if (!layers.length) history.delete(name);
        if (!top) return;
        const below = layers.at(-1) ?? under;
        if (below) table[name] = below.value;
        else delete table[name];
        changed(name);
      };
    },
    names: () => Object.keys(table),
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}
