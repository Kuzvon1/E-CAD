/** Kapitel und Bilder aus `docs/handbuch`, beim Bau in die Seite übernommen (kein Dateizugriff zur Laufzeit). */
import { buildBook } from './book';

const sources = import.meta.glob<string>('../../../../../docs/handbuch/{de,en}/*.md', {
  query: '?raw',
  import: 'default',
  eager: true,
});

const images = import.meta.glob<string>('../../../../../docs/handbuch/bilder/*.png', {
  query: '?url',
  import: 'default',
  eager: true,
});

export const ManualBook = buildBook(sources);

export const ManualImages: ReadonlyMap<string, string> = new Map(
  Object.entries(images).map(([path, url]) => [path.replace(/^.*\/|\.png$/g, ''), url]),
);
