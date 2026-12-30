import { indentWithTab } from '@codemirror/commands';
import { LanguageDescription } from '@codemirror/language';
import { languages } from '@codemirror/language-data';
import { Compartment, EditorState } from '@codemirror/state';
import { oneDark } from '@codemirror/theme-one-dark';
import { EditorView, keymap } from '@codemirror/view';
import { basicSetup } from 'codemirror';

export interface EditorHandle {
  text(): string;
  destroy(): void;
}

export function mountEditor(parent: HTMLElement, path: string, text: string, onChange: () => void, onSave: () => void): EditorHandle {
  const language = new Compartment();
  const theme = new Compartment();
  const dark = matchMedia('(prefers-color-scheme: dark)');
  const separator = text.includes('\r\n') ? '\r\n' : '\n';
  const view = new EditorView({
    parent,
    state: EditorState.create({
      doc: text,
      extensions: [
        keymap.of([{ key: 'Mod-s', run: () => (onSave(), true) }, indentWithTab]),
        basicSetup, language.of([]), theme.of(dark.matches ? oneDark : []), EditorState.lineSeparator.of(separator),
        EditorView.updateListener.of((update) => update.docChanged && onChange()),
      ],
    }),
  });
  const onTheme = () => view.dispatch({ effects: theme.reconfigure(dark.matches ? oneDark : []) });
  dark.addEventListener('change', onTheme);
  LanguageDescription.matchFilename(languages, path.split('/').pop()!)?.load().then(
    (support) => view.dispatch({ effects: language.reconfigure(support) }), () => {},
  );
  return {
    text: () => view.state.sliceDoc(),
    destroy() {
      dark.removeEventListener('change', onTheme);
      view.destroy();
    },
  };
}
