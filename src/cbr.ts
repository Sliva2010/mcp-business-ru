import { addDays, parseIsoDate, todayIso } from './dates.js';
import { type Fetch, request, TtlCache, UpstreamError } from './http.js';

export interface Rate {
  code: string;
  name: string;
  nominal: number;
  value: number;
  /** Курс за 1 единицу валюты в рублях */
  unitRate: number;
}

export interface RatesSnapshot {
  /** Дата, на которую ЦБ установил курсы (в выходные отличается от запрошенной) */
  date: string;
  rates: Rate[];
}

const CBR_URL = 'https://www.cbr.ru/scripts/XML_daily.asp';
const num = (s: string) => Number(s.replace(',', '.'));
const TAGS = {
  CharCode: /<CharCode>([^<]*)<\/CharCode>/,
  Name: /<Name>([^<]*)<\/Name>/,
  Nominal: /<Nominal>([^<]*)<\/Nominal>/,
  Value: /<Value>([^<]*)<\/Value>/,
} as const;
const tag = (xml: string, name: keyof typeof TAGS) => TAGS[name].exec(xml)?.[1] ?? '';

export function parseCbrXml(xml: string): RatesSnapshot {
  const date = /<ValCurs Date="(\d{2})\.(\d{2})\.(\d{4})"/.exec(xml);
  if (!date) throw new UpstreamError('ЦБ вернул неожиданный ответ (нет ValCurs)');
  const rates = [...xml.matchAll(/<Valute ID="[^"]*">([\s\S]*?)<\/Valute>/g)].map(([, body = '']) => {
    const nominal = num(tag(body, 'Nominal'));
    const value = num(tag(body, 'Value'));
    return { code: tag(body, 'CharCode'), name: tag(body, 'Name'), nominal, value, unitRate: value / nominal };
  });
  return { date: `${date[3]}-${date[2]}-${date[1]}`, rates };
}

export class CbrClient {
  readonly #cache = new TtlCache<RatesSnapshot>(60 * 60 * 1000);
  constructor(private readonly fetchImpl: Fetch = fetch) {}

  async rates(isoDate: string = todayIso()): Promise<RatesSnapshot> {
    const date = parseIsoDate(isoDate);
    if (date > addDays(parseIsoDate(todayIso()), 1)) throw new RangeError('ЦБ публикует курсы максимум на завтра');
    const [y, m, d] = isoDate.split('-');
    return this.#cache.get(isoDate, async () => {
      const res = await request(this.fetchImpl, `${CBR_URL}?date_req=${d}/${m}/${y}`, {
        headers: { 'User-Agent': 'mcp-business-ru' },
      });
      return parseCbrXml(new TextDecoder('windows-1251').decode(await res.arrayBuffer()));
    });
  }

  async convert(amount: number, from: string, to: string, isoDate?: string) {
    const snapshot = await this.rates(isoDate);
    const rub = (code: string): number => {
      if (code === 'RUB') return 1;
      const rate = snapshot.rates.find((r) => r.code === code);
      if (!rate) throw new RangeError(`ЦБ не устанавливает курс для валюты ${code}`);
      return rate.unitRate;
    };
    const result = (amount * rub(from)) / rub(to);
    return { amount, from, to, result: Math.round(result * 10_000) / 10_000, rateDate: snapshot.date };
  }
}
