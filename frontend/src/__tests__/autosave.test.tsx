import { fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Notes from '../screens/Notes';
import { installMockFetch, type MockController } from '../test/mockApi';
import { renderWithProviders } from '../test/render';

vi.mock('../screens/NoteEditor', async () => {
  const React = await import('react');

  function docToText(content: unknown): string {
    if (!content || typeof content !== 'object') return '';
    const node = content as { content?: unknown[]; text?: string };
    if (typeof node.text === 'string') return node.text;
    if (Array.isArray(node.content)) return node.content.map(docToText).join('\n\n');
    return '';
  }

  function textToDoc(text: string): unknown {
    return {
      type: 'doc',
      content: text.split(/\n{2,}/).map((p) => ({
        type: 'paragraph',
        content: p ? [{ type: 'text', text: p }] : [],
      })),
    };
  }

  function MockEditor(props: {
    content: unknown;
    onChange: (json: unknown, text: string) => void;
    ariaLabel?: string;
  }) {
    const [value, setValue] = React.useState(() => docToText(props.content));
    return React.createElement('textarea', {
      'aria-label': props.ariaLabel ?? 'Note body',
      value,
      rows: 6,
      onChange: (e: React.ChangeEvent<HTMLTextAreaElement>) => {
        setValue(e.target.value);
        props.onChange(textToDoc(e.target.value), e.target.value);
      },
    });
  }

  return { default: MockEditor };
});

describe('note autosave conflict', () => {
  let mock: MockController;

  beforeEach(() => {
    mock = installMockFetch();
  });

  afterEach(() => {
    mock.restore();
  });

  it('preserves the local draft on version conflict and saves it when the user chooses', async () => {
    mock.forceConflictOnNextPatch = true;
    renderWithProviders(<Notes />, { route: '/notes?open=note-1' });

    const editor = await screen.findByLabelText('Note body', undefined, { timeout: 5000 });
    expect(editor).toHaveValue('Ideas from the chapter on archives.');

    fireEvent.change(editor, { target: { value: 'My offline draft edit' } });

    expect(await screen.findByRole('alert', undefined, { timeout: 5000 })).toHaveTextContent(/Changed elsewhere/);
    // Local draft is still in the editor and persisted — not overwritten by the server version.
    expect(editor).toHaveValue('My offline draft edit');
    const draftRaw = localStorage.getItem('akashi-draft:note-1');
    expect(draftRaw).toContain('My offline draft edit');

    fireEvent.click(screen.getByRole('button', { name: /Keep my draft and save/ }));

    await waitFor(() => expect(screen.queryByText(/Changed elsewhere/)).not.toBeInTheDocument());
    const stored = mock.items('notes').find((n) => n.id === 'note-1');
    expect(stored?.body).toBe('My offline draft edit');
    expect(localStorage.getItem('akashi-draft:note-1')).toBeNull();
  });
});
