import { useState } from 'react';

export interface CommitInputProps {
  readonly value: string;
  readonly testId: string;
  readonly label: string;
  readonly maxLength?: number | undefined;
  readonly disabled?: boolean | undefined;
  readonly inputMode?: 'text' | 'decimal' | 'numeric' | undefined;
  readonly className?: string | undefined;
  /** Übernimmt den Text (Verlassen des Felds oder Eingabe); nur bei Änderung. */
  readonly onCommit: (text: string) => void;
}

/**
 * Eingabefeld, das erst beim Verlassen bzw. mit Eingabe übernimmt (ein Befehl je Änderung, nicht je
 * Tastendruck). Esc stellt den Modellwert wieder her. Folgt Modelländerungen (Undo, andere Fenster).
 */
export function CommitInput(props: CommitInputProps) {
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
    <input
      data-testid={props.testId}
      aria-label={props.label}
      // voller Text beim Überfahren, falls die Spalte ihn abschneidet
      title={props.value}
      className={props.className}
      value={draft}
      data-escape-local={draft === props.value ? undefined : ''}
      maxLength={props.maxLength}
      disabled={props.disabled}
      inputMode={props.inputMode}
      onChange={(e) => {
        setDraft(e.target.value);
      }}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          commit();
        } else if (e.key === 'Escape') {
          e.stopPropagation();
          setDraft(props.value);
        }
      }}
    />
  );
}
