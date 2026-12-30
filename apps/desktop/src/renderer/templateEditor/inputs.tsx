/** Eingabefelder, die erst beim Verlassen oder mit der Eingabetaste übernehmen (ein Undo-Schritt je Änderung). */
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { formatMm, parseMm } from './model';

export function Row(props: { readonly label: string; readonly children: ReactNode }) {
  return (
    <label className="te-row">
      <span>{props.label}</span>
      {props.children}
    </label>
  );
}

interface TextProps {
  readonly value: string;
  readonly testId: string;
  readonly maxLength?: number;
  readonly inputMode?: 'decimal' | 'numeric';
  /** `false` = abgelehnt, das Feld zeigt wieder den alten Wert. */
  readonly onCommit: (value: string) => boolean;
}

function CommitInner(props: TextProps) {
  const [text, setText] = useState(props.value);
  const commit = (): void => {
    if (text !== props.value && !props.onCommit(text)) setText(props.value);
  };
  return (
    <input
      data-testid={props.testId}
      value={text}
      maxLength={props.maxLength}
      inputMode={props.inputMode}
      onChange={(event) => {
        setText(event.target.value);
      }}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === 'Enter') {
          event.preventDefault();
          commit();
        }
      }}
    />
  );
}

export function CommitInput(props: TextProps) {
  // Neuer Wert von außen (Undo, anderes Element) → Eingabefeld neu aufbauen.
  return <CommitInner key={props.value} {...props} />;
}

/** Zahl in mm (Komma oder Punkt), Wert in 1/100 mm; `allowEmpty`: leer = `null`. */
export function MmRow(props: {
  readonly label: string;
  readonly testId: string;
  readonly value: number | null;
  readonly allowEmpty?: boolean;
  readonly onCommit: (value: number | null) => boolean;
  readonly onInvalid: () => void;
}) {
  const { i18n } = useTranslation();
  return (
    <Row label={props.label}>
      <CommitInput
        testId={props.testId}
        inputMode="decimal"
        value={props.value === null ? '' : formatMm(props.value, i18n.language)}
        onCommit={(text) => {
          if (props.allowEmpty === true && text.trim() === '') return props.onCommit(null);
          const value = parseMm(text);
          if (value === null) {
            props.onInvalid();
            return false;
          }
          return props.onCommit(value);
        }}
      />
    </Row>
  );
}
