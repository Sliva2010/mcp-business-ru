import { type Fetch, request, UpstreamError } from './http.js';

const BASE = 'https://suggestions.dadata.ru/suggestions/api/4_1/rs/findById';

const STATUS: Record<string, string> = {
  ACTIVE: 'действующая',
  LIQUIDATING: 'ликвидируется',
  LIQUIDATED: 'ликвидирована',
  BANKRUPT: 'банкротство',
  REORGANIZING: 'реорганизация',
};

const msToIso = (ms?: number | null) => (ms ? new Date(ms).toISOString().slice(0, 10) : null);

// biome-ignore lint/suspicious/noExplicitAny: ответ DaData содержит сотни полей, берём только нужные
type Raw = any;

export class MissingKeyError extends Error {
  constructor() {
    super(
      'Не задан DADATA_API_KEY. Бесплатный ключ (10 000 запросов в сутки): зарегистрируйтесь на dadata.ru, подтвердите почту и скопируйте API-ключ из личного кабинета.',
    );
  }
}

export class DadataClient {
  constructor(
    private readonly apiKey: string | undefined,
    private readonly fetchImpl: Fetch = fetch,
  ) {}

  async #find(kind: 'party' | 'bank', body: Record<string, unknown>): Promise<Raw[]> {
    if (!this.apiKey) throw new MissingKeyError();
    const res = await request(this.fetchImpl, `${BASE}/${kind}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        Authorization: `Token ${this.apiKey}`,
      },
      body: JSON.stringify(body),
    });
    const json = (await res.json()) as { suggestions?: Raw[] };
    if (!Array.isArray(json.suggestions)) throw new UpstreamError('DaData вернула неожиданный ответ');
    return json.suggestions;
  }

  async company(query: string, kpp?: string) {
    const [hit] = await this.#find('party', { query, count: 1, ...(kpp ? { kpp } : {}) });
    if (!hit) return null;
    const d = hit.data;
    return {
      name: d.name?.short_with_opf ?? hit.value,
      fullName: d.name?.full_with_opf ?? null,
      type: d.type === 'INDIVIDUAL' ? 'ИП' : 'Юрлицо',
      inn: d.inn,
      kpp: d.kpp ?? null,
      ogrn: d.ogrn,
      status: STATUS[d.state?.status] ?? d.state?.status ?? null,
      registrationDate: msToIso(d.state?.registration_date),
      liquidationDate: msToIso(d.state?.liquidation_date),
      director: d.management ? `${d.management.name} (${d.management.post})` : null,
      okved: d.okved ?? null,
      address: d.address?.value ?? null,
      branches: d.branch_count ?? 0,
    };
  }

  async bank(bic: string) {
    const [hit] = await this.#find('bank', { query: bic, count: 1 });
    if (!hit) return null;
    const d = hit.data;
    return {
      name: d.name?.payment ?? hit.value,
      bic: d.bic,
      correspondentAccount: d.correspondent_account ?? null,
      inn: d.inn ?? null,
      kpp: d.kpp ?? null,
      swift: d.swift ?? null,
      city: d.payment_city ?? null,
      status: STATUS[d.state?.status] ?? d.state?.status ?? null,
    };
  }
}
