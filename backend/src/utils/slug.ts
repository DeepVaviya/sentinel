import { randomBytes } from 'node:crypto';

export function slugify(value: string): string {
  const slug = value
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return slug || 'item';
}

export const slugWithSuffix = (value: string) => `${slugify(value)}-${randomBytes(3).toString('hex')}`;
