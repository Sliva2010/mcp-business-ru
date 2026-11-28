import { McpServer } from '@modelcontextprotocol/server';
import * as z from 'zod/v4';
import { ProductionCalendar } from './calendar.js';
import { CbrClient } from './cbr.js';
import { DadataClient } from './dadata.js';
import type { Fetch } from './http.js';
import { validateRequisites } from './validators.js';

export const VERSION = '1.0.0';

export interface ServerOptions {
  dadataApiKey?: string;
  fetch?: Fetch;
}

const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .describe('Дата в формате ГГГГ-ММ-ДД');
const currency = z
  .string()
  .regex(/^[A-Za-z]{3}$/)
  .transform((s) => s.toUpperCase())
  .describe('Код валюты ISO 4217: USD, EUR, CNY, RUB…');

const text = (value: unknown) => ({ content: [{ type: 'text' as const, text: JSON.stringify(value, null, 2) }] });

/** Ошибки сервиса превращаем в результат с isError — модель прочитает причину и сможет исправить запрос. */
async function safe(run: () => Promise<unknown>) {
  try {
    return text(await run());
  } catch (error) {
    return { content: [{ type: 'text' as const, text: (error as Error).message }], isError: true };
  }
}

export function createServer(options: ServerOptions = {}): McpServer {
  const fetchImpl = options.fetch ?? fetch;
  const cbr = new CbrClient(fetchImpl);
  const calendar = new ProductionCalendar(fetchImpl);
  const dadata = new DadataClient(options.dadataApiKey, fetchImpl);

  const server = new McpServer(
    { name: 'mcp-business-ru', version: VERSION },
    {
      instructions:
        'Инструменты для договорной и бухгалтерской работы в РФ: проверка реквизитов, данные компаний и банков, курсы ЦБ, производственный календарь. Даты — ГГГГ-ММ-ДД, часовой пояс — Москва.',
    },
  );

  server.registerTool(
    'validate_requisites',
    {
      title: 'Проверить реквизиты',
      description:
        'Офлайн-проверка контрольных чисел ИНН, ОГРН/ОГРНИП, формата КПП и БИК, ключа расчётного и корр. счёта по БИК. Не требует сети и ключей. Используйте перед выставлением счёта или подписанием договора.',
      inputSchema: z.object({
        inn: z.string().optional().describe('ИНН: 10 цифр (юрлицо) или 12 (ИП/физлицо)'),
        ogrn: z.string().optional().describe('ОГРН (13 цифр) или ОГРНИП (15)'),
        kpp: z.string().optional(),
        bic: z.string().optional().describe('БИК банка, 9 цифр'),
        account: z.string().optional().describe('Расчётный счёт, 20 цифр (нужен bic)'),
        corr_account: z.string().optional().describe('Корреспондентский счёт, 20 цифр (нужен bic)'),
      }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async (input) => {
      const result = validateRequisites(input);
      if (Object.keys(result).length === 0) {
        return { content: [{ type: 'text', text: 'Передайте хотя бы один реквизит' }], isError: true };
      }
      return text({ allValid: Object.values(result).every((r) => r.valid), fields: result });
    },
  );

  server.registerTool(
    'find_company',
    {
      title: 'Компания по ИНН/ОГРН',
      description:
        'Сведения из ЕГРЮЛ/ЕГРИП через DaData: название, статус (действующая/ликвидирована), дата регистрации, руководитель, ОКВЭД, адрес. Требует DADATA_API_KEY.',
      inputSchema: z.object({
        query: z
          .string()
          .regex(/^\d{10}$|^\d{12}$|^\d{13}$|^\d{15}$/)
          .describe('ИНН или ОГРН/ОГРНИП'),
        kpp: z.string().optional().describe('КПП — чтобы найти конкретный филиал'),
      }),
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    ({ query, kpp }) => safe(async () => (await dadata.company(query, kpp)) ?? `Компания ${query} не найдена`),
  );

  server.registerTool(
    'find_bank',
    {
      title: 'Банк по БИК',
      description:
        'Название банка, корр. счёт, ИНН/КПП, SWIFT по БИК — для заполнения платёжки и договора. Требует DADATA_API_KEY.',
      inputSchema: z.object({
        bic: z
          .string()
          .regex(/^\d{9}$/)
          .describe('БИК, 9 цифр'),
      }),
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    ({ bic }) => safe(async () => (await dadata.bank(bic)) ?? `Банк с БИК ${bic} не найден`),
  );

  server.registerTool(
    'currency_rates',
    {
      title: 'Курсы ЦБ РФ',
      description:
        'Официальные курсы валют ЦБ РФ на дату. Если на дату курс не устанавливался (выходной), ЦБ отдаёт последний действующий — фактическая дата в поле date.',
      inputSchema: z.object({
        date: isoDate.optional().describe('Дата ГГГГ-ММ-ДД, по умолчанию сегодня'),
        codes: z.array(currency).max(60).optional().describe('Фильтр по кодам валют; без фильтра — все'),
      }),
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    ({ date, codes }) =>
      safe(async () => {
        const snapshot = await cbr.rates(date);
        const rates = codes?.length ? snapshot.rates.filter((r) => codes.includes(r.code)) : snapshot.rates;
        return { date: snapshot.date, source: 'cbr.ru', rates };
      }),
  );

  server.registerTool(
    'convert_currency',
    {
      title: 'Пересчёт по курсу ЦБ',
      description: 'Пересчитывает сумму между валютами (включая RUB) по официальному курсу ЦБ РФ на дату.',
      inputSchema: z.object({
        amount: z.number().positive(),
        from: currency,
        to: currency,
        date: isoDate.optional(),
      }),
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    ({ amount, from, to, date }) => safe(() => cbr.convert(amount, from, to, date)),
  );

  server.registerTool(
    'working_days',
    {
      title: 'Рабочие дни за период',
      description:
        'Считает рабочие, нерабочие и сокращённые дни и норму часов (40-часовая неделя) по производственному календарю РФ, включая переносы праздников. Границы включительно.',
      inputSchema: z.object({ from: isoDate, to: isoDate }),
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    ({ from, to }) => safe(() => calendar.countWorkingDays(from, to)),
  );

  server.registerTool(
    'add_working_days',
    {
      title: 'Срок в рабочих днях',
      description:
        'Вычисляет дату через N рабочих дней после даты start (start не считается) — для сроков оплаты, поставки и ответа по договору («в течение 10 рабочих дней»).',
      inputSchema: z.object({ start: isoDate, days: z.number().int().min(1).max(500) }),
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    ({ start, days }) => safe(() => calendar.addWorkingDays(start, days)),
  );

  return server;
}
