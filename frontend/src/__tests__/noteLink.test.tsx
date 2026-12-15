import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import NoteEditor from '../screens/NoteEditor';
import { renderWithProviders } from '../test/render';

// jsdom lacks layout APIs ProseMirror calls while scrolling a selection into
// view; empty rects are fine here because no layout is asserted.
const zeroRect = { x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0, toJSON: () => ({}) };
for (const proto of [Range.prototype, Element.prototype]) {
  const holder = proto as unknown as Record<string, unknown>;
  if (typeof holder.getClientRects !== 'function') {
    holder.getClientRects = () => [];
  }
  if (typeof holder.getBoundingClientRect !== 'function') {
    holder.getBoundingClientRect = () => zeroRect;
  }
}

describe('note editor Add link dialog', () => {
  it('uses a dialog (not window.prompt) and rejects an unsafe URL before applying a valid one', async () => {
    const user = userEvent.setup();
    const promptSpy = vi.spyOn(window, 'prompt').mockImplementation(() => null);
    const onChange = vi.fn();
    try {
      renderWithProviders(
        <NoteEditor
          content={{
            type: 'doc',
            content: [
              { type: 'paragraph', content: [{ type: 'text', text: 'Example article' }] },
            ],
          }}
          onChange={onChange}
        />,
      );
      const editor = await screen.findByRole('textbox', { name: 'Note body' });
      editor.focus();
      await user.keyboard('{Control>}a{/Control}');

      await user.click(screen.getByRole('button', { name: 'Add link' }));
      const dialog = await screen.findByRole('dialog', { name: 'Add link' });
      const input = within(dialog).getByLabelText('Link URL');

      await user.type(input, 'javascript:alert(1)');
      await user.click(within(dialog).getByRole('button', { name: 'Add link' }));
      expect(await within(dialog).findByRole('alert')).toHaveTextContent('Only http:// and https:// links can be saved.');
      expect(screen.getByRole('dialog', { name: 'Add link' })).toBeInTheDocument();
      expect(promptSpy).not.toHaveBeenCalled();

      await user.clear(input);
      await user.type(input, 'https://example.com/article');
      await user.click(within(dialog).getByRole('button', { name: 'Add link' }));
      await waitFor(() => {
        expect(screen.queryByRole('dialog', { name: 'Add link' })).not.toBeInTheDocument();
      });
      expect(promptSpy).not.toHaveBeenCalled();
      await waitFor(() => {
        const payloads = onChange.mock.calls.map((c) => JSON.stringify(c[0]));
        expect(payloads.some((p) => p.includes('https://example.com/article'))).toBe(true);
      });
      expect(document.querySelector('.tiptap a')?.getAttribute('href')).toBe('https://example.com/article');
    } finally {
      promptSpy.mockRestore();
    }
  });
});
