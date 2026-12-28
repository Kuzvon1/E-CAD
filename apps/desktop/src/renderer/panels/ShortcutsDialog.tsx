import { useTranslation } from 'react-i18next';
import { ShortcutGroups, Shortcuts, type Shortcut } from '@ecad/core/contracts';
import { Modal } from '../ui/Modal';

/** Zwei Menüeinträge teilen sich einen Text (zweites Kürzel für „Wiederholen“). */
const menuTextId = (id: string): string => (id === 'edit.redoAlt' ? 'edit.redo' : id);

export interface ShortcutsDialogProps {
  readonly onClose: () => void;
}

/** Übersicht „Tastenkürzel“ (ADR 0080), erzeugt aus der Tabelle `Shortcuts`. */
export function ShortcutsDialog({ onClose }: ShortcutsDialogProps) {
  const { t } = useTranslation();
  const keyName = (accelerator: string): string =>
    accelerator
      .split('+')
      .map((part) => t(`shortcuts.keys.${part}`, { defaultValue: part }))
      .join('+');
  const text = (entry: Shortcut): string =>
    entry.scope === 'menu'
      ? t(`menu.${menuTextId(entry.id)}`).replace(/ *…$/, '')
      : t(`shortcuts.canvas.${entry.id}`);
  return (
    <Modal title={t('shortcuts.title')} testId="shortcuts-dialog" wide onClose={onClose}>
      {ShortcutGroups.map((group) => (
        <table key={group} className="shortcut-table">
          <caption>{t(`shortcuts.groups.${group}`)}</caption>
          <tbody>
            {Shortcuts.filter((entry) => entry.group === group).map((entry) => (
              <tr key={`${entry.scope}.${entry.id}`} data-shortcut={entry.id}>
                <th scope="row">{text(entry)}</th>
                <td>
                  {entry.keys.map((key) => (
                    <kbd key={key}>{keyName(key)}</kbd>
                  ))}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ))}
    </Modal>
  );
}
