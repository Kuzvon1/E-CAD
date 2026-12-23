import { useState } from 'react';

export interface CellEditorProps {
  readonly value: string;
  /** Angezeigt, solange das Feld leer ist. */
  readonly placeholder?: string | undefined;
  readonly label: string;
  readonly language: string;
  readonly maxLength: number;
  /** Mehrzeiliger Quelltext: Umschalt+Eingabe fügt eine Zeile ein. */
  readonly multiline: boolean;
  /** Ein Befehl je Änderung (Verlassen oder Eingabe), nie je Tastendruck. */
  readonly onCommit: (text: string) => void;
}

/** Zelle der Übersetzungstabelle. Wie CommitInput, aber mit Zeilenumbrüchen. */
export function CellEditor(props: CellEditorProps) {
  const [draft, setDraft] = useState(props.value);
  const [last, setLast] = useState(props.value);
  if (props.value !== last) {
    setLast(props.value);
    setDraft(props.value);
  }
  const commit = (): void => {
    if (draft !== props.value) props.onCommit(draft);
  };
  return (
    <textarea
      data-testid="translation-cell"
      data-language={props.language}
      aria-label={props.label}
      title={props.value}
      lang={props.language}
      rows={2}
      value={draft}
      placeholder={props.placeholder}
      maxLength={props.maxLength}
      data-escape-local={draft === props.value ? undefined : ''}
      onChange={(event) => {
        setDraft(event.target.value);
      }}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === 'Enter' && !(props.multiline && event.shiftKey)) {
          event.preventDefault();
          commit();
        } else if (event.key === 'Escape') {
          event.stopPropagation();
          setDraft(props.value);
        }
      }}
    />
  );
}
