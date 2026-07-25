import { openAICompatibleProviderDescriptor as provider } from '../constants.js';
import type { AIModel } from '../models/model.js';
import { openAIModels } from '../models/model.js';
import { isAzureUrl } from '../utils/ai.utils.js';
import { OpenAICompatibleProviderBase } from './openAICompatibleProviderBase.js';

type OpenAICompatibleModel = AIModel<typeof provider.id>;
const fallbackModels: OpenAICompatibleModel[] = openAIModels(provider);

function deriveModelsUrl(chatUrl: string): string {
	const url = new URL(chatUrl);
	// Strip trailing /chat/completions, /v1/chat/completions, etc.
	const pathname = url.pathname.replace(/\/v\d*\/chat\/completions\/?$/i, '').replace(/\/chat\/completions\/?$/i, '');
	url.pathname = `${pathname.endsWith('/') ? pathname.slice(0, -1) : pathname}/v1/models`;
	return url.toString();
}

export class OpenAICompatibleProvider extends OpenAICompatibleProviderBase<typeof provider.id> {
	readonly id = provider.id;
	readonly name = provider.name;
	protected readonly descriptor = provider;
	protected readonly config = {
		keyUrl: undefined,
		keyValidator: /(?:sk-)?[a-zA-Z0-9]{32,}/,
	};

	private _models: readonly AIModel<typeof provider.id>[] | undefined;

	async getModels(): Promise<readonly AIModel<typeof provider.id>[]> {
		if (this._models != null) return this._models;

		const cfg = this.context.getProviderConfig(this.id);
		const url = cfg.url;
		if (!url) return fallbackModels;

		try {
			const modelsUrl = deriveModelsUrl(url);
			const rsp = await this.context.fetch(modelsUrl, {
				method: 'GET',
				headers: { Accept: 'application/json' },
			});
			if (!rsp.ok) return fallbackModels;

			const data = (await rsp.json()) as { data?: Array<{ id: string }> };
			if (!data.data?.length) return fallbackModels;

			this._models = data.data.map(
				(m): AIModel<typeof provider.id> => ({
					id: m.id,
					name: m.id,
					maxTokens: { input: 16384, output: 4096 },
					provider: { id: provider.id, name: provider.name },
					temperature: 0.7,
				}),
			);
			return this._models;
		} catch {
			return fallbackModels;
		}
	}

	protected getUrl(_model?: AIModel<typeof provider.id>): string | undefined {
		const cfg = this.context.getProviderConfig(this.id);
		if (!cfg.enabled) return undefined;

		return cfg.url || undefined;
	}

	private async getOrPromptBaseUrl(silent: boolean, hasApiKey: boolean): Promise<string | undefined> {
		const orgConf = this.context.getProviderConfig(this.id);
		if (!orgConf.enabled) return undefined;
		if (orgConf.url) return orgConf.url;

		const url = this.getUrl();

		if (silent || (url != null && hasApiKey)) return url;

		return this.context.getOrPromptUrl(
			this.id,
			{
				currentUrl: url,
				title: 'Connect to OpenAI-Compatible Provider',
				placeholder: `Please enter your provider's URL to use this feature`,
				validator: u => (isAzureUrl(u) ? 'Use the Azure OpenAI provider instead' : undefined),
			},
			silent,
		);
	}

	override async configured(silent: boolean): Promise<boolean> {
		const hasApiKey = await super.configured(true);

		const url = await this.getOrPromptBaseUrl(silent, hasApiKey);
		if (!url || isAzureUrl(url)) return false;

		return silent ? hasApiKey : super.configured(silent);
	}
}
