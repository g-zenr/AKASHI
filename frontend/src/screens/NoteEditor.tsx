import Link from '@tiptap/extension-link';
import { EditorContent, useEditor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import { Bold, Italic, Link2, List, ListOrdered } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { btnGhost } from '../components/ui';

export interface NoteEditorProps {
  content: unknown;
  onChange: (json: unknown, text: string) => void;
  ariaLabel?: string;
}

function isDoc(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null;
}

export default function NoteEditor({ content, onChange, ariaLabel = 'Note body' }: NoteEditorProps) {
  const onChangeRef = useRef(onChange);
  useEffect(() => {
    onChangeRef.current = onChange;
  });
  const lastEmitted = useRef<unknown>(null);

  const editor = useEditor({
    extensions: [StarterKit, Link.configure({ openOnClick: false, autolink: true })],
    content: isDoc(content) ? (content as never) : undefined,
    editorProps: {
      attributes: { 'aria-label': ariaLabel, role: 'textbox' },
    },
    onUpdate: ({ editor: ed }) => {
      const json: unknown = ed.getJSON();
      lastEmitted.current = json;
      onChangeRef.current(json, ed.getText());
    },
  });

  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    if (isDoc(content) && JSON.stringify(content) !== JSON.stringify(lastEmitted.current)) {
      try {
        editor.commands.setContent(content as never);
      } catch {
        return;
      }
      lastEmitted.current = content;
    }
    // Only react to an external reset (server version load), tracked via content identity changes from parent key resets.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor]);

  if (!editor) {
    return <p className="text-sm text-zinc-500">Loading editor…</p>;
  }

  const btn = `${btnGhost} px-2.5 py-1.5`;
  const applyLink = () => {
    const url = window.prompt('Link URL (https://…):');
    if (!url) return;
    editor.chain().focus().extendMarkRange('link').setLink({ href: url }).run();
  };

  return (
    <div className="rounded-md border border-zinc-300 dark:border-zinc-700">
      <div className="flex flex-wrap gap-1.5 border-b border-zinc-200 p-2 dark:border-zinc-800" role="toolbar" aria-label="Formatting">
        <button type="button" className={btn} aria-label="Bold" aria-pressed={editor.isActive('bold')} onClick={() => editor.chain().focus().toggleBold().run()}>
          <Bold className="h-4 w-4" aria-hidden />
        </button>
        <button type="button" className={btn} aria-label="Italic" aria-pressed={editor.isActive('italic')} onClick={() => editor.chain().focus().toggleItalic().run()}>
          <Italic className="h-4 w-4" aria-hidden />
        </button>
        <button type="button" className={btn} aria-label="Heading" aria-pressed={editor.isActive('heading', { level: 2 })} onClick={() => editor.chain().focus().toggleHeading({ level: 2 }).run()}>
          H2
        </button>
        <button type="button" className={btn} aria-label="Bullet list" aria-pressed={editor.isActive('bulletList')} onClick={() => editor.chain().focus().toggleBulletList().run()}>
          <List className="h-4 w-4" aria-hidden />
        </button>
        <button type="button" className={btn} aria-label="Ordered list" aria-pressed={editor.isActive('orderedList')} onClick={() => editor.chain().focus().toggleOrderedList().run()}>
          <ListOrdered className="h-4 w-4" aria-hidden />
        </button>
        <button type="button" className={btn} aria-label="Add link" onClick={applyLink}>
          <Link2 className="h-4 w-4" aria-hidden />
        </button>
      </div>
      <EditorContent editor={editor} className="tiptap px-3 py-2" />
    </div>
  );
}
