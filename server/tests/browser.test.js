const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

let classify; let blocked;
test.before(async () => {
  const mod = await import(pathToFileURL(path.join(__dirname, '../../client/src/lib/browser.js')).href);
  classify = mod.classifyBrowserInput;
  blocked = mod.isBlockedHost;
});

test('words become catalogue search', () => {
  assert.deepEqual(classify('tamil songs'), { kind: 'search', query: 'tamil songs' });
});
test('bare domain and full URL become page', () => {
  assert.equal(classify('en.wikipedia.org').kind, 'page');
  assert.equal(classify('https://archive.org/details/x').url, 'https://archive.org/details/x');
});
test('youtube video URLs convert to Watch Together video', () => {
  for (const u of [
    'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    'https://youtu.be/dQw4w9WgXcQ',
    'https://www.youtube.com/shorts/dQw4w9WgXcQ',
    'm.youtube.com/watch?v=dQw4w9WgXcQ',
  ]) {
    const c = classify(u);
    assert.equal(c.kind, 'video', u);
    assert.equal(c.video.videoId, 'dQw4w9WgXcQ');
  }
});
test('youtube home/search becomes video search', () => {
  assert.equal(classify('youtube.com').kind, 'youtube-home');
  assert.equal(classify('https://www.youtube.com/results?search_query=lofi').query, 'lofi');
});
test('direct mp4/webm becomes video', () => {
  const c = classify('https://example.com/movie.mp4?x=1');
  assert.equal(c.kind, 'video');
  assert.equal(c.video.sourceType, 'direct');
});
test('dangerous schemes rejected', () => {
  assert.equal(classify('javascript:alert(1)').kind, 'invalid');
  assert.equal(classify('https://user:pass@example.com').kind, 'invalid');
});
test('blocked hosts detected', () => {
  assert.equal(blocked('https://www.netflix.com/watch/1'), true);
  assert.equal(blocked('https://en.wikipedia.org'), false);
});
