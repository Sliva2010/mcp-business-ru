#!/usr/bin/env node
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { createServer, VERSION } from './server.js';

void serveStdio(() => createServer({ dadataApiKey: process.env.DADATA_API_KEY }));
console.error(
  `mcp-business-ru ${VERSION} запущен (stdio)${process.env.DADATA_API_KEY ? '' : ' — без DADATA_API_KEY, find_company/find_bank отключены'}`,
);
