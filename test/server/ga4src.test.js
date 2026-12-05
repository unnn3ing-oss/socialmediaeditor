import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classify, groupSources, fbByPage, mediumBase } from '../../server/core/ga4src.js';

test('來源分組：使用者 GA4 前 25 名', () => {
  const c = (s, m) => { const r = classify(s, m); return r.group + (r.sub ? '/' + r.sub : ''); };
  assert.equal(c('facebook', 'fbarticlepic'), 'social/fb');
  assert.equal(c('l.facebook.com', 'referral'), 'social/fb');
  assert.equal(c('m.facebook.com', 'referral'), 'social/fb');
  assert.equal(c('Threads', 'Threads'), 'social/threads');
  assert.equal(c('l.threads.com', 'referral'), 'social/threads');
  assert.equal(c('ig_text_post_permalink', 'Threads'), 'social/threads');
  assert.equal(c('instagram', 'social'), 'social/ig');
  assert.equal(c('google', 'organic'), 'search/google');
  assert.equal(c('news.google.com', 'referral'), 'search/google');
  assert.equal(c('tw.search.yahoo.com', 'referral'), 'search/yahoo');
  assert.equal(c('bing', 'organic'), 'search/bing');
  assert.equal(c('duckduckgo', 'organic'), 'search/other_search');
  assert.equal(c('LineNewsPush', 'push'), 'line/line_news');
  assert.equal(c('line', 'line_news'), 'line/line_news');
  assert.equal(c('LineNewsPush', 'enewsline'), 'line/line_ent');
  assert.equal(c('(direct)', '(none)'), 'direct');
  assert.equal(c('(not set)', '(not set)'), 'direct');
  assert.equal(c('chatgpt.com', 'ai-assistant'), 'direct');
});

test('來源分組加總與占比', () => {
  const r = groupSources([
    { source: 'facebook', medium: 'fbarticlepic', views: 30 },
    { source: 'Threads', medium: 'Threads', views: 10 },
    { source: 'google', medium: 'organic', views: 40 },
    { source: 'LineNewsPush', medium: 'enewsline', views: 5 },
    { source: '(direct)', medium: '(none)', views: 15 }
  ]);
  assert.equal(r.total, 100);
  const g = Object.fromEntries(r.groups.map((x) => [x.key, x]));
  assert.equal(g.social.views, 40);
  assert.equal(g.social.share, 0.4);
  assert.deepEqual(g.social.subs.map((s) => s.name), ['FB', 'Threads']);
  assert.equal(g.search.share, 0.4);
  assert.equal(g.line.subs[0].name, '娛樂');
  assert.equal(g.direct.views, 15);
  assert.deepEqual(r.groups.map((x) => x.key), ['social', 'search', 'line', 'direct']);
  assert.equal(groupSources([]).total, 0);
});

test('臉書導流依粉專：medium 對粉專 UTM 家族', () => {
  assert.equal(mediumBase('fbarticlepic'), 'fbarticle');
  assert.equal(mediumBase('fbarticlecomments'), 'fbarticle');
  const pages = [
    { id: '1', short: '新聞', utm: '?utm_source=facebook&utm_medium=fbarticlepic', utmText: '?&utm_source=facebook&utm_medium=fbarticletext' },
    { id: '2', short: '少康', utm: 'utm_source=facebook&utm_medium=2100roompic', utmText: '' }
  ];
  const r = fbByPage([
    { source: 'facebook', medium: 'fbarticlepic', views: 50 },
    { source: 'facebook', medium: 'fbarticlecomments', views: 20 },
    { source: 'facebook', medium: '2100roomlink', views: 30 },
    { source: 'facebook', medium: 'tvbsplus', views: 5 },
    { source: 'l.facebook.com', medium: 'referral', views: 99 },
    { source: 'google', medium: 'organic', views: 999 }
  ], pages);
  assert.deepEqual(r, [
    { name: '新聞', page: '1', views: 70 },
    { name: '少康', page: '2', views: 30 },
    { name: 'tvbsplus', page: '', views: 5 }
  ]);
});
