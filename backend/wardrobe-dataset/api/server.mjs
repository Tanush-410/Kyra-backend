#!/usr/bin/env node
// The query API over HTTP, for services that aren't in Node. Returns JSON metadata and paths, never images.
//
//   node api/server.mjs --port 4100
//   GET /items?gender=male&category=shirt&compatibleWith=warm,neutral&mst=7&build=broad&limit=5
//   GET /items/M_WARM_006
//   GET /fits?group=bottom&build=slim&height=tall&goal=add
//   GET /mst?hex=%23A07E56            or  /mst?L=55&a=8&b=27
//
// Listens on 127.0.0.1 only (a local service for the mirror's own backend).

import http from 'node:http';
import { openCatalogue } from './catalogue.mjs';

const port = Number(process.argv[process.argv.indexOf('--port') + 1]) || 4100;
const wardrobe = openCatalogue();
const LISTS = new Set(['gender', 'palette', 'compatibleWith', 'category', 'subcategory', 'occasion', 'style', 'fit']);
const NUMBERS = new Set(['mst', 'limit', 'offset', 'colorTolerance']);

function filtersFrom(params) {
  const filters = {};
  for (const [key, value] of params) {
    if (LISTS.has(key)) filters[key] = value.split(',');
    else if (NUMBERS.has(key)) filters[key] = Number(value);
    else if (['verifiedOnly', 'includeDuplicates'].includes(key)) filters[key] = value === 'true' || value === '1';
    else filters[key] = value;
  }
  return filters;
}

http
  .createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const send = (code, body) => {
      res.writeHead(code, { 'content-type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(body));
    };
    try {
      if (req.method !== 'GET') return send(405, { error: 'GET only' });
      if (url.pathname === '/items') return send(200, wardrobe.query(filtersFrom(url.searchParams)));
      if (url.pathname.startsWith('/items/')) {
        const item = wardrobe.get(decodeURIComponent(url.pathname.slice(7)));
        return item ? send(200, item) : send(404, { error: 'No such item.' });
      }
      if (url.pathname === '/fits') return send(200, wardrobe.recommendFits(Object.fromEntries(url.searchParams)));
      if (url.pathname === '/mst') {
        const p = url.searchParams;
        const mst = p.get('hex') ? wardrobe.mstFromHex(p.get('hex')) : wardrobe.mstFromLab(['L', 'a', 'b'].map((k) => Number(p.get(k))));
        return send(200, { mst });
      }
      return send(404, { error: 'Try /items, /items/:id, /fits or /mst.' });
    } catch (error) {
      return send(500, { error: error.message });
    }
  })
  .listen(port, '127.0.0.1', () => console.log(`Kyra wardrobe API on http://127.0.0.1:${port} (${wardrobe.count()} items)`));
