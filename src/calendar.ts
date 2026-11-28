import { addDays, dayOfYear, parseIsoDate, toIso } from './dates.js';
import { type Fetch, request, TtlCache, UpstreamError } from './http.js';

/** 0 — рабочий, 1 — нерабочий, 2 — сокращённый (предпраздничный) */
export type DayKind = 0 | 1 | 2;

const API = 'https://isdayoff.ru/api/getdata';

export class ProductionCalendar {
  readonly #cache = new TtlCache<DayKind[]>(24 * 60 * 60 * 1000);
  constructor(private readonly fetchImpl: Fetch = fetch) {}

  year(year: number): Promise<DayKind[]> {
    return this.#cache.get(String(year), async () => {
      const res = await request(this.fetchImpl, `${API}?year=${year}&pre=1&cc=ru`);
      const body = (await res.text()).trim();
      if (!/^[012]+$/.test(body) || body.length < 365) {
        throw new UpstreamError(`Производственный календарь на ${year} год недоступен (ответ: ${body.slice(0, 20)})`);
      }
      return [...body].map(Number) as DayKind[];
    });
  }

  async kind(date: Date): Promise<DayKind> {
    const days = await this.year(date.getUTCFullYear());
    return days[dayOfYear(date)] as DayKind;
  }

  async countWorkingDays(fromIso: string, toIsoDate: string) {
    const from = parseIsoDate(fromIso);
    const to = parseIsoDate(toIsoDate);
    if (to < from) throw new RangeError('Дата окончания раньше даты начала');
    if (to.getUTCFullYear() - from.getUTCFullYear() > 2)
      throw new RangeError('Период — не больше трёх календарных лет');
    let working = 0;
    let shortened = 0;
    let nonWorking = 0;
    for (let d = from; d <= to; d = addDays(d, 1)) {
      const kind = await this.kind(d);
      if (kind === 1) nonWorking++;
      else {
        working++;
        if (kind === 2) shortened++;
      }
    }
    return {
      from: fromIso,
      to: toIsoDate,
      calendarDays: working + nonWorking,
      workingDays: working,
      shortenedDays: shortened,
      nonWorkingDays: nonWorking,
      /** Норма часов при 40-часовой неделе: предпраздничный день короче на 1 час */
      workingHours: working * 8 - shortened,
    };
  }

  /** Дата, наступающая через N рабочих дней после start (сам start не считается). */
  async addWorkingDays(startIso: string, days: number) {
    if (!Number.isInteger(days) || days < 1 || days > 500) throw new RangeError('Количество рабочих дней: от 1 до 500');
    let d = parseIsoDate(startIso);
    for (let left = days; left > 0; ) {
      d = addDays(d, 1);
      if ((await this.kind(d)) !== 1) left--;
    }
    return { start: startIso, workingDays: days, date: toIso(d) };
  }
}
