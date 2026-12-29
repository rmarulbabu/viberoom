const { describe, test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');

process.env.JWT_SECRET = 'test-secret';
process.env.NODE_ENV = 'test';
process.env.VIBEROOM_BROWSE_SOURCE = 'demo'; // videos search must not fake results
delete process.env.YOUTUBE_API_KEY;
delete process.env.GOOGLE_SEARCH_API_KEY;
delete process.env.BING_SEARCH_API_KEY;

const { createApp } = require('../src/app');
const {
  parseBingWeb, parseDdgWeb, parseBingNews, parseBingImages, parseDdgImages,
  decodeBingRedirect,
} = require('../src/utils/search');

const b64 = (s) => Buffer.from(s).toString('base64').replace(/\+/g, '-').replace(/\//g, '_');

describe('search parsers', () => {
  test('Bing web: decodes redirect, title, snippet, site', () => {
    const target = 'https://example.com/tamil-songs';
    const html = `<ol><li class="b_algo"><h2><a target="_blank" href="https://www.bing.com/ck/a?!&amp;&amp;u=a1${b64(target)}&amp;ntb=1">Tamil <strong>Songs</strong></a></h2><div><p>Latest Tamil hits &amp; melodies.</p></div></li></ol>`;
    const [r] = parseBingWeb(html);
    assert.equal(r.url, target);
    assert.equal(r.title, 'Tamil Songs');
    assert.equal(r.site, 'example.com');
    assert.match(r.description, /Latest Tamil hits & melodies/);
  });

  test('DuckDuckGo web: decodes uddg redirect', () => {
    const html = `<a class="result__a" href="//duckduckgo.com/l/?uddg=${encodeURIComponent('https://news.example.org/story')}">A Story</a>
      <a class="result__snippet" href="#">Snippet text here</a>`;
    const [r] = parseDdgWeb(html);
    assert.equal(r.url, 'https://news.example.org/story');
    assert.equal(r.title, 'A Story');
    assert.equal(r.description, 'Snippet text here');
  });

  test('Bing news: title, author site, snippet', () => {
    const html = `<a target="_blank" class="title" data-author="Oneindia" href="https://www.oneindia.com/chennai/story.html">Chennai rains return</a>
      <div class="snippet">Rain expected this weekend in Chennai.</div>`;
    const [r] = parseBingNews(html);
    assert.equal(r.type, 'news');
    assert.equal(r.site, 'Oneindia');
    assert.match(r.description, /Rain expected/);
  });

  test('Bing images: murl/turl/purl from escaped JSON', () => {
    const blob = JSON.stringify({
      murl: 'https://img.example.com/cat.jpg',
      turl: 'https://tse.example.com/th?id=cat',
      purl: 'https://example.com/cats',
      t: 'A cat',
    }).replace(/"/g, '&quot;');
    const [r] = parseBingImages(`<a class="iusc" m="${blob}"></a>`);
    assert.equal(r.image, 'https://img.example.com/cat.jpg');
    assert.equal(r.thumbnail, 'https://tse.example.com/th?id=cat');
    assert.equal(r.url, 'https://example.com/cats');
    assert.equal(r.title, 'A cat');
  });

  test('DuckDuckGo images JSON + dangerous URLs dropped', () => {
    const results = parseDdgImages({
      results: [
        { title: 'Cat', url: 'https://example.com/cats', image: 'https://img.example.com/cat.jpg', thumbnail: 'https://img.example.com/t.jpg' },
        { title: 'Bad', url: 'javascript:alert(1)', image: 'javascript:alert(1)' },
      ],
    });
    assert.equal(results.length, 1);
    assert.equal(results[0].site, 'example.com');
  });

  test('decodeBingRedirect passes plain URLs through', () => {
    assert.equal(decodeBingRedirect('https://example.com/a?b=1'), 'https://example.com/a?b=1');
  });
});

describe('search endpoint', () => {
  let mongo; let server; let io; let baseUrl; let token;

  before(async () => {
    mongo = await MongoMemoryServer.create();
    await mongoose.connect(mongo.getUri());
    const created = createApp();
    server = created.server; io = created.io;
    await new Promise((r) => server.listen(0, r));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
    const res = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'searcher', email: 'searcher@example.com', password: 'password123' }),
    });
    token = (await res.json()).token;
    assert.ok(token);
  });

  after(async () => {
    io.close();
    await new Promise((r) => server.close(r));
    await mongoose.disconnect();
    await mongo.stop();
  });

  const get = async (path, tok) => {
    const res = await fetch(`${baseUrl}${path}`, {
      headers: tok ? { authorization: `Bearer ${tok}` } : {},
    });
    return { status: res.status, body: await res.json() };
  };

  test('requires auth', async () => {
    assert.equal((await get('/api/search?q=test')).status, 401);
  });

  test('validates q, type and page', async () => {
    assert.equal((await get('/api/search', token)).status, 400);
    assert.equal((await get('/api/search?q=x&type=bogus', token)).status, 400);
    assert.equal((await get('/api/search?q=x&page=0', token)).status, 400);
    assert.equal((await get('/api/search?q=x&page=99', token)).status, 400);
  });

  test('videos search never presents demo catalogue as results', async () => {
    const { status, body } = await get('/api/search?q=tamil%20songs&type=videos', token);
    assert.equal(status, 200);
    assert.deepEqual(body.results, []);
    assert.equal(body.source, 'unavailable');
    assert.ok(body.note);
  });
});
