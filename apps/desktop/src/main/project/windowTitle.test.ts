import type { ProjectState } from '@ecad/core/contracts';
import { describe, expect, it } from 'vitest';
import { formatWindowTitle } from './windowTitle';

const open = (over: Partial<Extract<ProjectState, { status: 'open' }>>): ProjectState => ({
  status: 'open',
  info: {
    projectId: 'x',
    name: 'Anlage',
    description: '',
    createdAt: '',
    modifiedAt: '',
    createdWithAppVersion: '0',
  },
  filePath: null,
  fileName: null,
  isDirty: false,
  schemaVersion: 1,
  lastMigration: null,
  ...over,
});

describe('formatWindowTitle', () => {
  it('ohne Projekt nur App-Name', () => {
    expect(formatWindowTitle({ status: 'none' }, 'ECAD Studio')).toBe('ECAD Studio');
  });
  it('Projektname, Dirty-Stern, Dateiname hat Vorrang', () => {
    expect(formatWindowTitle(open({}), 'ECAD Studio')).toBe('Anlage – ECAD Studio');
    expect(formatWindowTitle(open({ isDirty: true }), 'ECAD Studio')).toBe('Anlage* – ECAD Studio');
    expect(formatWindowTitle(open({ fileName: 'a.ecad', isDirty: true }), 'ECAD Studio')).toBe(
      'a.ecad* – ECAD Studio',
    );
  });
});
