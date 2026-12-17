import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ConfigError, ConflictError, readRule, saveRule } from './config';

describe('saveRule', () => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cm-rules-'));
	fs.cpSync('data.example', dir, { recursive: true });
	const file = 'cards/axis-debit.yaml';

	it('rejects invalid edits and leaves the file untouched', () => {
		const { content, version } = readRule(file, dir);
		const broken = content.replace('rate: 0', 'rate: "zero"');
		expect(() => saveRule(file, broken, version, dir)).toThrow(ConfigError);
		// cross-file check: valid YAML that names an unknown merchant is also refused
		expect(() => saveRule(file, content + '  - { name: x, merchants: [nope], rate: 0.1 }\n', version, dir)).toThrow(
			/unknown merchant "nope"/
		);
		expect(readRule(file, dir).content).toBe(content);
	});

	it('saves valid edits, then refuses a stale version', () => {
		const { content, version } = readRule(file, dir);
		const next = content.replace('name: Axis Debit', 'name: Axis Debit Card');
		const v2 = saveRule(file, next, version, dir);
		expect(readRule(file, dir)).toEqual({ content: next, version: v2 });
		expect(() => saveRule(file, content, version, dir)).toThrow(ConflictError);
	});

	it('creates new card files but never overwrites or escapes the data dir', () => {
		const card = readRule(file, dir).content.replace('id: axis-debit', 'id: new-one');
		saveRule('cards/new-one.yaml', card, 'new', dir);
		expect(() => saveRule('cards/new-one.yaml', card, 'new', dir)).toThrow(ConflictError);
		expect(() => saveRule('../evil.yaml', card, 'new', dir)).toThrow(ConfigError);
		expect(() => saveRule('cards/../../evil.yaml', card, 'new', dir)).toThrow(ConfigError);
	});
});
