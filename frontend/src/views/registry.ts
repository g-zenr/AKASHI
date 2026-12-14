import { CheckSquare, FileText, FolderKanban, Inbox, type LucideIcon } from 'lucide-react';
import type { Collection, ItemType } from '../api/types';

/**
 * Per-type view registry. Shared list/form/detail components render whatever
 * type is selected here. Later modules (events, journal, bookmarks,
 * documents, decisions, habits, goals, learning, expenses, …) are added by
 * registering a new entry plus a lazy route in App.tsx — no other screen
 * needs to change. They are intentionally absent until built.
 */
export interface TypeView {
  type: ItemType;
  collection: Collection;
  label: string;
  singular: string;
  icon: LucideIcon;
  route: string;
  defaultStatus: string;
  statuses: string[];
  inNav: boolean;
}

export const typeRegistry: Record<string, TypeView> = {
  task: {
    type: 'task',
    collection: 'tasks',
    label: 'Tasks',
    singular: 'Task',
    icon: CheckSquare,
    route: '/tasks',
    defaultStatus: 'todo',
    statuses: ['todo', 'in_progress', 'done'],
    inNav: true,
  },
  note: {
    type: 'note',
    collection: 'notes',
    label: 'Notes',
    singular: 'Note',
    icon: FileText,
    route: '/notes',
    defaultStatus: 'active',
    statuses: ['draft', 'active'],
    inNav: true,
  },
  project: {
    type: 'project',
    collection: 'projects',
    label: 'Projects',
    singular: 'Project',
    icon: FolderKanban,
    route: '/projects',
    defaultStatus: 'planning',
    statuses: ['planning', 'active', 'on_hold', 'completed', 'cancelled'],
    inNav: true,
  },
  inbox: {
    type: 'inbox',
    collection: 'inbox',
    label: 'Inbox',
    singular: 'Inbox item',
    icon: Inbox,
    route: '/inbox',
    defaultStatus: 'captured',
    statuses: ['captured', 'processed'],
    inNav: true,
  },
};

export const registryTypes = Object.values(typeRegistry);
export const navTypes = registryTypes.filter((t) => t.inNav);

export function viewForType(type: string): TypeView | undefined {
  return typeRegistry[type];
}

export function routeForItem(type: string, id: string): string {
  const v = viewForType(type);
  return v ? `${v.route}?open=${encodeURIComponent(id)}` : '/search';
}
