#!/usr/bin/env node
/**
 * Fetch the "Currently Reading" books from a Goodreads profile and write
 * them to src/data/reading.json.
 *
 * Reads the shelf widget (/review/custom_widget/<user>), the embed
 * Goodreads offers for blogs. It's public and needs no auth. The shelf
 * RSS feeds were retired in October 2026, and the profile page now
 * answers scripts with a bot check.
 *
 * Usage:
 *   GOODREADS_USER=<user id> node scripts/fetch-goodreads.mjs
 */

import { writeFile, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const user = process.env.GOODREADS_USER;
if (!user || !/^\d+$/.test(user)) {
  console.error('Set GOODREADS_USER to your numeric Goodreads user id (from goodreads.com/user/show/<id>).');
  process.exit(1);
}

// Goodreads caches a widget's books by widget_id, so every run asks with a fresh one
const widgetId = `sync${Date.now()}`;
const url = new URL(`https://www.goodreads.com/review/custom_widget/${user}`);
url.search = new URLSearchParams({
  shelf: 'currently-reading',
  num_books: '10',
  sort: 'date_added',
  order: 'd',
  widget_id: widgetId,
}).toString();

const res = await fetch(url, {
  headers: { 'user-agent': 'Mozilla/5.0 (literallysofia.github.io reading sync)' },
});
if (!res.ok) {
  console.error(`Goodreads responded ${res.status}. Leaving reading.json as is.`);
  process.exit(1);
}
const script = await res.text();

// The widget is a script: var widget_code = '<html>' then var widget_div = …
const literal = script.match(/var widget_code = '([\s\S]*?)'\s*;?\s*\n\s*var widget_div/)?.[1];
if (!literal) {
  console.error('Unexpected widget response (did Goodreads change it?). Leaving reading.json as is.');
  process.exit(1);
}
const html = literal.replace(/\\n/g, '\n').replace(/\\(["'\/\\])/g, '$1');

const decode = (text) =>
  text
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code) => String.fromCodePoint(parseInt(code, 16)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;|&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .trim();

const books = html
  .split('gr_custom_each_container')
  .slice(1)
  .map((entry) => {
    const title = entry.match(/gr_custom_title[^>]*>\s*<a[^>]*>([^<]+)<\/a>/)?.[1];
    const author = entry.match(/gr_custom_author[^>]*>\s*by\s*<a[^>]*>([^<]+)<\/a>/)?.[1];
    if (!title || !author) return null;
    // The cover file is named after the book id: …/books/1677267561l/123004944._SY75_.jpg
    const bookId = entry.match(/\/books\/[^/]+\/(\d+)\./)?.[1];
    // "Queen of Shadows (Throne of Glass, #4)" → title + series
    const [, name, series] = decode(title).match(/^(.*?)(?:\s*\(([^)]*#[^)]*)\))?$/);
    return {
      title: name,
      ...(series ? { series } : {}),
      author: decode(author),
      url: bookId ? `https://www.goodreads.com/book/show/${bookId}` : `https://www.goodreads.com/user/show/${user}`,
    };
  })
  .filter(Boolean);

const out = path.join(path.dirname(fileURLToPath(import.meta.url)), '../src/data/reading.json');
await mkdir(path.dirname(out), { recursive: true });
await writeFile(out, JSON.stringify({ books }, null, 2) + '\n');
console.log(`Wrote ${books.length} book(s) to ${path.relative(process.cwd(), out)}`);
