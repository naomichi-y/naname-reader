import { useRef, useState } from 'react';
import { api } from './api.js';

const DRAG_SCROLL_EDGE = 48;
const DRAG_SCROLL_STEP = 14;

const moveItem = (list, id, targetId, where) => {
  const item = list.find((x) => x.id === id);
  const rest = list.filter((x) => x.id !== id);
  const index = rest.findIndex((x) => x.id === targetId);
  rest.splice(where === 'after' ? index + 1 : index, 0, item);
  return rest;
};

// Reordering the feeds and categories of the sidebar, by dragging or with Alt and the arrow keys
export function useFeedSorting({ feeds, categories, setFeeds, setCategories, onFailed }) {
  const dragging = useRef(null);
  const [dropHint, setDropHint] = useState(null);

  const showHint = (kind, id, where) =>
    setDropHint((hint) => (hint && hint.kind === kind && hint.id === id && hint.where === where ? hint : { kind, id, where }));

  const dropTarget = (e, kind, id) => {
    const drag = dragging.current;
    if (!drag) return null;
    if (drag.kind === 'feed' && kind === 'category') return 'into';
    if (drag.kind === 'category') return null;
    if (drag.kind !== kind || drag.id === id || id == null) return null;
    const rect = e.currentTarget.getBoundingClientRect();
    return e.clientY > rect.top + rect.height / 2 ? 'after' : 'before';
  };

  // Categories with many feeds do not fit on screen and cannot be targeted by upper/lower halves, so decide by direction rather than position:
  // before when brought from below, after when brought from above. Uncategorized is always last, so place it just before that
  const groupDropTarget = (id) => {
    const drag = dragging.current;
    if (!drag || drag.kind !== 'category' || drag.id === id) return null;
    if (id == null) return 'before';
    const from = categories.findIndex((c) => c.id === drag.id);
    const to = categories.findIndex((c) => c.id === id);
    return from > to ? 'before' : 'after';
  };

  // The browser's own auto-scroll sometimes does not work, so scroll manually when nearing the top or bottom edge while dragging
  const scrollWhileDragging = (e) => {
    if (!dragging.current) return;
    const nav = e.currentTarget;
    const rect = nav.getBoundingClientRect();
    if (e.clientY < rect.top + DRAG_SCROLL_EDGE) nav.scrollTop -= DRAG_SCROLL_STEP;
    else if (e.clientY > rect.bottom - DRAG_SCROLL_EDGE) nav.scrollTop += DRAG_SCROLL_STEP;
  };

  const applyDrop = async (drag, kind, id, where) => {
    try {
      if (drag.kind === 'category') {
        const list =
          id == null
            ? [...categories.filter((c) => c.id !== drag.id), categories.find((c) => c.id === drag.id)]
            : moveItem(categories, drag.id, id, where);
        setCategories(list);
        await api.reorder({ kind: 'categories', ids: list.map((c) => c.id) });
      } else {
        const categoryId = where === 'into' ? id : feeds.find((f) => f.id === id).category_id;
        const moved = feeds.map((f) => (f.id === drag.id ? { ...f, category_id: categoryId } : f));
        const list =
          where === 'into'
            ? [...moved.filter((f) => f.id !== drag.id), moved.find((f) => f.id === drag.id)]
            : moveItem(moved, drag.id, id, where);
        setFeeds(list);
        await api.reorder({
          kind: 'feeds',
          category_id: categoryId,
          ids: list.filter((f) => f.category_id === categoryId).map((f) => f.id),
        });
      }
    } catch (err) {
      onFailed(err);
    }
  };

  const sortable = (kind, id, draggable = true) => ({
    draggable,
    onDragStart: (e) => {
      dragging.current = { kind, id };
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', `${kind}:${id}`);
    },
    onDragEnd: () => {
      dragging.current = null;
      setDropHint(null);
    },
    onKeyDown: (e) => {
      if (!draggable || !e.altKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
      e.preventDefault();
      const list = kind === 'category' ? categories : feeds.filter((f) => f.category_id === feeds.find((x) => x.id === id)?.category_id);
      const neighbor = list[list.findIndex((x) => x.id === id) + (e.key === 'ArrowUp' ? -1 : 1)];
      if (neighbor) applyDrop({ kind, id }, kind, neighbor.id, e.key === 'ArrowUp' ? 'before' : 'after');
    },
    onDragOver: (e) => {
      const where = dropTarget(e, kind, id);
      if (!where) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      showHint(kind, id, where);
    },
    onDrop: (e) => {
      const where = dropTarget(e, kind, id);
      const drag = dragging.current;
      // Whatever this row does not handle is left to the outside (the category group)
      if (!where || !drag) return;
      dragging.current = null;
      setDropHint(null);
      e.preventDefault();
      applyDrop(drag, kind, id, where);
    },
  });
  const groupSortable = (id) => ({
    onDragOver: (e) => {
      const where = groupDropTarget(id);
      if (!where) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      showHint('group', id, where);
    },
    onDrop: (e) => {
      const where = groupDropTarget(id);
      const drag = dragging.current;
      if (!where || !drag) return;
      dragging.current = null;
      setDropHint(null);
      e.preventDefault();
      applyDrop(drag, 'category', id, where);
    },
  });
  const dropClass = (kind, id) => (dropHint && dropHint.kind === kind && dropHint.id === id ? ` drop-${dropHint.where}` : '');

  return { sortable, groupSortable, dropClass, scrollWhileDragging };
}
