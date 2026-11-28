import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { createMcpHandler } from '@modelcontextprotocol/server';
import { afterEach, describe, expect, it } from 'vitest';
import type { Fetch } from '../src/http.js';
import { createServer } from '../src/server.js';

const CBR_XML = `<?xml version="1.0" encoding="windows-1251"?><ValCurs Date="27.11.2026" name="Foreign Currency Market"><Valute ID="R01235"><NumCode>840</NumCode><CharCode>USD</CharCode><Nominal>1</Nominal><Name>Доллар США</Name><Value>80,0000</Value><VunitRate>80</VunitRate></Valute><Valute ID="R01239"><NumCode>978</NumCode><CharCode>EUR</CharCode><Nominal>1</Nominal><Name>Евро</Name><Value>92,5000</Value><VunitRate>92,5</VunitRate></Valute><Valute ID="R01375"><NumCode>156</NumCode><CharCode>CNY</CharCode><Nominal>10</Nominal><Name>Юаней</Name><Value>110,0000</Value><VunitRate>11</VunitRate></Valute></ValCurs>`;

/** Календарь: все дни рабочие, кроме 1–8 января и выходных; 31 декабря — нерабочий, 30 декабря — сокращённый. */
function fakeYear(year: number): string {
  const days: string[] = [];
  for (let d = new Date(Date.UTC(year, 0, 1)); d.getUTCFullYear() === year; d = new Date(d.getTime() + 86_400_000)) {
    const dow = d.getUTCDay();
    const m = d.getUTCMonth();
    const day = d.getUTCDate();
    if ((m === 0 && day <= 8) || dow === 0 || dow === 6 || (m === 11 && day === 31)) days.push('1');
    else if (m === 11 && day === 30) days.push('2');
    else days.push('0');
  }
  return days.join('');
}

const calls: string[] = [];
const fakeFetch: Fetch = async (input, init) => {
  const url = String(input);
  calls.push(url);
  if (url.startsWith('https://www.cbr.ru/')) {
    const bytes = new Uint8Array([...CBR_XML].map((ch) => (ch.charCodeAt(0) < 128 ? ch.charCodeAt(0) : 0xc4)));
    return new Response(bytes);
  }
  if (url.startsWith('https://isdayoff.ru/')) {
    return new Response(fakeYear(Number(new URL(url).searchParams.get('year'))));
  }
  if (url.includes('findById/party')) {
    expect(new Headers(init?.headers).get('Authorization')).toBe('Token test-key');
    return Response.json({
      suggestions: [
        {
          value: 'ПАО СБЕРБАНК',
          data: {
            inn: '7707083893',
            ogrn: '1027700132195',
            kpp: '773601001',
            type: 'LEGAL',
            name: { short_with_opf: 'ПАО СБЕРБАНК', full_with_opf: 'ПУБЛИЧНОЕ АКЦИОНЕРНОЕ ОБЩЕСТВО "СБЕРБАНК РОССИИ"' },
            state: { status: 'ACTIVE', registration_date: 677376000000, liquidation_date: null },
            management: { name: 'Греф Герман Оскарович', post: 'ПРЕЗИДЕНТ' },
            okved: '64.19',
            address: { value: 'г Москва, ул Вавилова, д 19' },
            branch_count: 88,
          },
        },
      ],
    });
  }
  return new Response('not found', { status: 404 });
};

let client: Client;
let handler: ReturnType<typeof createMcpHandler>;

async function connect(dadataApiKey?: string) {
  handler = createMcpHandler(() => createServer({ fetch: fakeFetch, dadataApiKey }));
  const transport = new StreamableHTTPClientTransport(new URL('http://test.local/mcp'), {
    fetch: (url, init) => handler.fetch(new Request(url, init)),
  });
  client = new Client({ name: 'test', version: '1.0.0' }, { versionNegotiation: { mode: 'auto' } });
  await client.connect(transport);
}

const json = (result: Awaited<ReturnType<Client['callTool']>>) =>
  JSON.parse((result.content as { type: string; text: string }[])[0]?.text ?? 'null');

afterEach(async () => {
  await client?.close();
  await handler?.close();
  calls.length = 0;
});

describe('MCP-сервер', () => {
  it('публикует все инструменты с описаниями', async () => {
    await connect();
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual([
      'add_working_days',
      'convert_currency',
      'currency_rates',
      'find_bank',
      'find_company',
      'validate_requisites',
      'working_days',
    ]);
    for (const tool of tools) expect(tool.description?.length).toBeGreaterThan(40);
  });

  it('validate_requisites работает без сети', async () => {
    await connect();
    const result = await client.callTool({
      name: 'validate_requisites',
      arguments: { inn: '7707083893', bic: '044525225', corr_account: '30101810400000000225' },
    });
    expect(json(result).allValid).toBe(true);
    expect(calls).toHaveLength(0);
  });

  it('currency_rates фильтрует валюты и учитывает номинал', async () => {
    await connect();
    const result = await client.callTool({
      name: 'currency_rates',
      arguments: { date: '2026-11-27', codes: ['usd', 'CNY'] },
    });
    const body = json(result);
    expect(body.date).toBe('2026-11-27');
    expect(body.rates.map((r: { code: string }) => r.code)).toEqual(['USD', 'CNY']);
    expect(body.rates[1].unitRate).toBe(11);
  });

  it('convert_currency считает кросс-курс', async () => {
    await connect();
    const result = await client.callTool({
      name: 'convert_currency',
      arguments: { amount: 1000, from: 'EUR', to: 'USD', date: '2026-11-27' },
    });
    expect(json(result).result).toBe(1156.25);
  });

  it('convert_currency сообщает о неизвестной валюте как isError', async () => {
    await connect();
    const result = await client.callTool({
      name: 'convert_currency',
      arguments: { amount: 1, from: 'XXX', to: 'RUB', date: '2026-11-27' },
    });
    expect(result.isError).toBe(true);
  });

  it('working_days учитывает праздники и сокращённые дни', async () => {
    await connect();
    const result = await client.callTool({ name: 'working_days', arguments: { from: '2026-12-28', to: '2027-01-11' } });
    const body = json(result);
    // 28, 29, 30 декабря (30-е сокращённый), 11 января — рабочие
    expect(body).toMatchObject({ workingDays: 4, shortenedDays: 1, calendarDays: 15, workingHours: 31 });
  });

  it('add_working_days перескакивает новогодние каникулы и год', async () => {
    await connect();
    const result = await client.callTool({ name: 'add_working_days', arguments: { start: '2026-12-29', days: 3 } });
    expect(json(result).date).toBe('2027-01-12');
  });

  it('find_company без ключа объясняет, где его взять', async () => {
    await connect();
    const result = await client.callTool({ name: 'find_company', arguments: { query: '7707083893' } });
    expect(result.isError).toBe(true);
    expect(JSON.stringify(result.content)).toMatch(/dadata\.ru/);
  });

  it('find_company возвращает компактную карточку', async () => {
    await connect('test-key');
    const result = await client.callTool({ name: 'find_company', arguments: { query: '7707083893' } });
    expect(json(result)).toMatchObject({
      name: 'ПАО СБЕРБАНК',
      status: 'действующая',
      registrationDate: '1991-06-20',
      director: 'Греф Герман Оскарович (ПРЕЗИДЕНТ)',
    });
  });

  it('отклоняет некорректную дату до вызова обработчика', async () => {
    await connect();
    const result = await client.callTool({ name: 'working_days', arguments: { from: '27.11.2026', to: '2026-12-01' } });
    expect(result.isError).toBe(true);
    expect(calls).toHaveLength(0);
  });
});
