import type { Visibility } from '../generated/prisma/enums.js';

/** A top-level folder is at depth 1; nothing may sit deeper than this. */
export const MAX_FOLDER_DEPTH = 5;

export interface TreeFolder {
  id: string;
  parentId: string | null;
  ownerId: string;
  visibility: Visibility;
}

export interface TreeDeck {
  folderId: string | null;
  visibility: Visibility;
  cardCount: number;
}

export interface FolderStats {
  depth: number;
  childCount: number;
  directDeckCount: number;
  deckCount: number;
  cardCount: number;
}

/**
 * The folders of one or more owners with the decks in them, held in memory: a user has at most a
 * few hundred folders, so depths, cycles and totals are computed here rather than in SQL.
 *
 * Others see a folder or a deck only when it is not PRIVATE; a shared folder's totals go down
 * through its non-private subfolders only, and count only non-private decks.
 */
export class FolderForest {
  private readonly byId = new Map<string, TreeFolder>();
  private readonly children = new Map<string, TreeFolder[]>();
  private readonly decks = new Map<string, TreeDeck[]>();

  constructor(folders: TreeFolder[], decks: TreeDeck[]) {
    for (const folder of folders) this.byId.set(folder.id, folder);
    for (const folder of folders) {
      if (folder.parentId && this.byId.has(folder.parentId)) {
        push(this.children, folder.parentId, folder);
      }
    }
    for (const deck of decks) {
      if (deck.folderId) push(this.decks, deck.folderId, deck);
    }
  }

  get(id: string): TreeFolder | undefined {
    return this.byId.get(id);
  }

  /** Ancestors from the top level down to the parent; [] for a top-level folder. */
  ancestors(id: string): TreeFolder[] {
    const chain: TreeFolder[] = [];
    const seen = new Set([id]);
    let parentId = this.byId.get(id)?.parentId;
    while (parentId && !seen.has(parentId)) {
      const parent = this.byId.get(parentId);
      if (!parent) break;
      seen.add(parentId);
      chain.unshift(parent);
      parentId = parent.parentId;
    }
    return chain;
  }

  depth(id: string): number {
    return this.ancestors(id).length + 1;
  }

  /** Every folder below this one, at any level. */
  descendantIds(id: string): Set<string> {
    const found = new Set<string>();
    const stack = [id];
    while (stack.length) {
      for (const child of this.children.get(stack.pop()!) ?? []) {
        if (child.id === id || found.has(child.id)) continue;
        found.add(child.id);
        stack.push(child.id);
      }
    }
    return found;
  }

  /** Levels in the subtree, counting the folder itself: 1 for a folder without subfolders. */
  height(id: string): number {
    const below = (folderId: string, seen: Set<string>): number => {
      let deepest = 0;
      for (const child of this.children.get(folderId) ?? []) {
        if (seen.has(child.id)) continue;
        deepest = Math.max(
          deepest,
          below(child.id, new Set(seen).add(child.id)),
        );
      }
      return deepest + 1;
    };
    return below(id, new Set([id]));
  }

  /** Direct subfolders the viewer can see. */
  visibleChildren(id: string, viewerId: string): TreeFolder[] {
    return (this.children.get(id) ?? []).filter((child) =>
      canSee(viewerId, child),
    );
  }

  /** The folder and every subfolder the viewer reaches from it, parents before children. */
  visibleSubtree(id: string, viewerId: string): TreeFolder[] {
    const root = this.byId.get(id);
    if (!root) return [];
    const result = [root];
    const seen = new Set([id]);
    for (let i = 0; i < result.length; i++) {
      for (const child of this.visibleChildren(result[i].id, viewerId)) {
        if (seen.has(child.id)) continue;
        seen.add(child.id);
        result.push(child);
      }
    }
    return result;
  }

  stats(id: string, viewerId: string): FolderStats {
    const owner = this.byId.get(id)?.ownerId;
    const visibleDecks = (folderId: string) =>
      (this.decks.get(folderId) ?? []).filter(
        (deck) => owner === viewerId || deck.visibility !== 'PRIVATE',
      );
    let deckCount = 0;
    let cardCount = 0;
    for (const folder of this.visibleSubtree(id, viewerId)) {
      for (const deck of visibleDecks(folder.id)) {
        deckCount++;
        cardCount += deck.cardCount;
      }
    }
    return {
      depth: this.depth(id),
      childCount: this.visibleChildren(id, viewerId).length,
      directDeckCount: visibleDecks(id).length,
      deckCount,
      cardCount,
    };
  }
}

export function canSee(
  viewerId: string,
  folder: Pick<TreeFolder, 'ownerId' | 'visibility'>,
): boolean {
  return folder.ownerId === viewerId || folder.visibility !== 'PRIVATE';
}

/** Case-insensitive order by title, then id, for folders and decks shown as a tree. */
export function byTitle<T extends { title: string; id: string }>(
  a: T,
  b: T,
): number {
  return (
    a.title.localeCompare(b.title, 'vi', { sensitivity: 'base' }) ||
    (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
  );
}

function push<T>(map: Map<string, T[]>, key: string, value: T): void {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}
