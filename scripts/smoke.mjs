// Живая проверка: запускает собранный сервер по stdio и вызывает инструменты на реальных API.
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';

const client = new Client({ name: 'smoke', version: '1.0.0' });
await client.connect(new StdioClientTransport({ command: process.execPath, args: ['dist/index.js'] }));

const call = async (name, args) => {
  const result = await client.callTool({ name, arguments: args });
  console.log(`\n▶ ${name} ${JSON.stringify(args)}${result.isError ? '  [isError]' : ''}`);
  console.log(result.content[0].text.slice(0, 600));
};

await call('currency_rates', { codes: ['USD', 'EUR', 'CNY'] });
await call('convert_currency', { amount: 150000, from: 'RUB', to: 'CNY' });
await call('working_days', { from: '2026-12-01', to: '2026-12-31' });
await call('add_working_days', { start: '2026-12-25', days: 10 });
await call('validate_requisites', {
  inn: '7707083893',
  ogrn: '1027700132195',
  bic: '044525225',
  corr_account: '30101810400000000225',
});
await call('find_company', { query: '7707083893' });
await client.close();
