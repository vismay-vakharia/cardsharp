import { error } from '@sveltejs/kit';
import { ConfigError, readRule, ruleFiles } from '#lib/server/config.ts';
import type { PageServerLoad } from './$types';

const template = (id: string) => `# Paste the card's T&C into Claude Code to fill this in. First matching earn rule wins.
id: ${id}
name: ${id}
kind: credit            # credit | debit
bank: bank-name
network: visa           # visa | mastercard | rupay | amex | diners
actual_account: ""      # exact account name in Actual
statement_day: 1
due_days: 20
reward: { type: cashback }
earn:
  - name: base
    rate: 0.01
`;

export const load: PageServerLoad = async ({ url }) => {
	const files = ruleFiles();
	const newId = url.searchParams.get('new');
	const file = newId ? `cards/${newId}.yaml` : (url.searchParams.get('file') ?? files[0]);
	try {
		const { content, version } = readRule(file);
		return { files, file, version, content: version === 'new' ? template(newId ?? 'new-card') : content };
	} catch (e) {
		if (e instanceof ConfigError) error(400, e.message);
		throw e;
	}
};
