import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';
import { applyFix, ConfigError, loadConfig } from './config';

it('quick fixes edit merchants.yaml in place, keep comments, and are validated', () => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cm-fix-'));
	fs.cpSync('data.example', dir, { recursive: true });
	const before = fs.readFileSync(path.join(dir, 'merchants.yaml'), 'utf8');

	applyFix({ kind: 'category', actual: 'Cab | Metro', category: 'cab' }, dir);
	applyFix({ kind: 'merchant', merchant: 'amazon', payee: 'AMZ\\*PAY' }, dir);
	applyFix({ kind: 'merchant', merchant: 'zudio', payee: 'zudio|trent', category: 'grocery', channel: 'offline' }, dir);

	const after = fs.readFileSync(path.join(dir, 'merchants.yaml'), 'utf8');
	const comments = (s: string) => s.split('\n').filter((l) => l.trim().startsWith('#'));
	expect(comments(after)).toEqual(comments(before));
	const m = loadConfig(dir).merchants;
	expect(m.categories_from_actual['Cab | Metro']).toBe('cab');
	expect(m.merchants.amazon.payee).toMatch(/\|AMZ\\\*PAY$/);
	expect(m.merchants.zudio).toEqual({ category: 'grocery', payee: 'zudio|trent', channel: 'offline' });

	expect(() => applyFix({ kind: 'merchant', merchant: 'x', payee: '(', category: 'grocery' }, dir)).toThrow(ConfigError);
	expect(fs.readFileSync(path.join(dir, 'merchants.yaml'), 'utf8')).toBe(after); // refused, nothing written
});
