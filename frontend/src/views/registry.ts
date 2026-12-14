import {
  BookOpen,
  Bookmark,
  Calendar,
  CheckSquare,
  Clock,
  FileArchive,
  FileText,
  Flag,
  FolderKanban,
  GraduationCap,
  Inbox,
  Repeat,
  Scale,
  Target,
  Wallet,
  type LucideIcon,
} from 'lucide-react';
import type { Collection, ItemType } from '../api/types';

/**
 * Per-type view registry. Shared list/form/detail components render whatever
 * type is selected here. Later modules are added by registering a new entry
 * plus a lazy route in App.tsx — no other screen needs to change.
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
  /** Offered in quick capture. Sub-items created from a parent (milestones, sessions) are excluded. */
  inCapture?: boolean;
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
    statuses: ['backlog', 'todo', 'in_progress', 'in_review', 'done', 'cancelled'],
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
  event: {
    type: 'event',
    collection: 'events',
    label: 'Events',
    singular: 'Event',
    icon: Calendar,
    route: '/calendar',
    defaultStatus: 'scheduled',
    statuses: ['scheduled', 'completed', 'cancelled'],
    inNav: false,
    inCapture: false,
  },
  journal: {
    type: 'journal',
    collection: 'journal',
    label: 'Journal',
    singular: 'Journal entry',
    icon: BookOpen,
    route: '/journal',
    defaultStatus: 'draft',
    statuses: ['draft', 'published'],
    inNav: true,
  },
  bookmark: {
    type: 'bookmark',
    collection: 'bookmarks',
    label: 'Bookmarks',
    singular: 'Bookmark',
    icon: Bookmark,
    route: '/library/bookmarks',
    defaultStatus: 'unread',
    statuses: ['unread', 'reading', 'saved'],
    inNav: true,
  },
  document: {
    type: 'document',
    collection: 'documents',
    label: 'Documents',
    singular: 'Document',
    icon: FileArchive,
    route: '/library/documents',
    defaultStatus: 'uploading',
    statuses: ['uploading', 'ready', 'failed'],
    inNav: true,
    inCapture: false,
  },
  decision: {
    type: 'decision',
    collection: 'decisions',
    label: 'Decisions',
    singular: 'Decision',
    icon: Scale,
    route: '/decisions',
    defaultStatus: 'proposed',
    statuses: ['proposed', 'accepted', 'rejected', 'superseded'],
    inNav: true,
  },
  habit: {
    type: 'habit',
    collection: 'habits',
    label: 'Habits',
    singular: 'Habit',
    icon: Repeat,
    route: '/habits',
    defaultStatus: 'active',
    statuses: ['active', 'paused'],
    inNav: true,
  },
  goal: {
    type: 'goal',
    collection: 'goals',
    label: 'Goals',
    singular: 'Goal',
    icon: Target,
    route: '/goals',
    defaultStatus: 'active',
    statuses: ['active', 'achieved', 'abandoned'],
    inNav: true,
  },
  milestone: {
    type: 'milestone',
    collection: 'milestones',
    label: 'Milestones',
    singular: 'Milestone',
    icon: Flag,
    route: '/goals',
    defaultStatus: 'pending',
    statuses: ['pending', 'achieved', 'missed'],
    inNav: false,
    inCapture: false,
  },
  expense: {
    type: 'expense',
    collection: 'expenses',
    label: 'Expenses',
    singular: 'Expense',
    icon: Wallet,
    route: '/expenses',
    defaultStatus: 'recorded',
    statuses: ['pending', 'recorded'],
    inNav: true,
    inCapture: false,
  },
  learning: {
    type: 'learning',
    collection: 'learning',
    label: 'Learning',
    singular: 'Learning item',
    icon: GraduationCap,
    route: '/learning',
    defaultStatus: 'planned',
    statuses: ['planned', 'in_progress', 'paused', 'completed'],
    inNav: true,
  },
  session: {
    type: 'session',
    collection: 'sessions',
    label: 'Sessions',
    singular: 'Session',
    icon: Clock,
    route: '/learning',
    defaultStatus: 'planned',
    statuses: ['planned', 'completed', 'cancelled'],
    inNav: false,
    inCapture: false,
  },
};

export const registryTypes = Object.values(typeRegistry);
export const navTypes = registryTypes.filter((t) => t.inNav);
export const capturableTypes = registryTypes.filter((t) => t.inCapture !== false);

export function viewForType(type: string): TypeView | undefined {
  return typeRegistry[type];
}

export function routeForItem(type: string, id: string, parentId?: string | null): string {
  const v = viewForType(type);
  if (!v) return '/search';
  // Milestones are edited from their goal and sessions from their learning
  // item, so opening those sub-items means opening the parent there.
  if ((type === 'milestone' || type === 'session') && parentId) {
    return `${v.route}?open=${encodeURIComponent(parentId)}`;
  }
  return `${v.route}?open=${encodeURIComponent(id)}`;
}

/** Route for a full item (uses parentId for milestones/sessions). */
export function routeForItemObject(item: { type: string; id: string; parentId?: string | null }): string {
  return routeForItem(item.type, item.id, item.parentId);
}
