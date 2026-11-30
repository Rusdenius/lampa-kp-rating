'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const src = fs.readFileSync(require.resolve('../kp-rating.js'), 'utf8');
const a = src.indexOf('  function norm(s)');
const b = src.indexOf('  /* ================= источники', a);
const context = {};
vm.runInNewContext(src.slice(a, b), context);
const {score, titleOf} = context;
function movie(title, original_title) {return {title, original_title, year:1989};}
test('localized cards retain their rating priority', () => {
  assert.equal(score('Мать',1989,{nameRu:'Мать',nameEn:null,year:1989}),10);
});
test('alternate title participates in matching', () => {
  assert.ok(score('Мать',1989,{nameRu:'Mother',nameEn:null,year:1989},'Mother')>=10);
  assert.ok(score('Mamma',1989,{nameRu:'Мать',nameEn:null,year:1989},'Мать')>=10);
});
test('title fields include the alternative', () => {
  assert.equal(titleOf(movie('Мать','Mother')), 'Мать');
});

async function run(item, network, years) {
  const handlers = {}, cache = {}, requests = [];
  const Lampa = {
    Listener: {follow(k,f) {handlers[k]=f;}},
    Storage: {field(k) {if(['kpr_replace','kpr_snapshot','kpr_colors','kpr_debug'].includes(k))return k==='kpr_snapshot' ? item.snapshot !== false : true;if(k==='kpr_source')return 'kinopoisk.ru';}},
    Manifest: {}, Noty: {show() {}}, Android: {httpReq: network}
  };
  const manifest = {};
  (years || [1989, 2018]).forEach(function (y) { manifest[y] = {n:1}; });
  const store = {getItem(k) {if(k==='kpr20_dbman')return JSON.stringify({t:Date.now(),years:manifest});},setItem(k,v){cache[k]=v;},removeItem(){},length:0};
  vm.runInNewContext(src,{window:{Lampa,localStorage:store,AndroidJS:{}},console,setTimeout,clearTimeout});
  const originalHttp=Lampa.Android.httpReq;
  Lampa.Android.httpReq=(p,c)=>{requests.push(p.url);originalHttp(p,c);};
  handlers.request_secuses({params:{url:'https://api.themoviedb.org/3/list'},data:{results:[item]}});
  await new Promise(r=>setTimeout(r,40));
  return {item,cache,requests};
}
function yearFixture(p,c) {const m=p.url.match(/data\/(\d+)\.json$/);if(m)return c.complite(JSON.parse(fs.readFileSync('data/'+m[1]+'.json','utf8')));return false;}
test('original title is a database key without extra suggest requests', async () => {
  const result=await run({id:42,title:'Зелёная книга',original_title:'Green Book',release_date:'2018-11-16',vote_average:7},(p,c)=>{if(yearFixture(p,c))return;assert.fail('suggest must not be needed')});
  assert.equal(result.item.vote_average,8.55);
});

test('a zero TMDB rating also passes the list filter', async () => {
  const result = await run({id:42,title:'Мать',release_date:'1989-01-01',vote_average:0}, (p,c)=>{
    if(yearFixture(p,c))return;
    assert.fail('suggest must not be needed');
  });
  assert.equal(result.item.vote_average,8.084);
});
test('exact-year unrated namesake must not hide a rated film in an adjacent year', async () => {
  const result = await run({id:42,title:'Мать',release_date:'1990-01-01',vote_average:7}, (p,c)=>{
    if(yearFixture(p,c))return;
    assert.fail('suggest must not be needed');
  }, [1989,1990]);
  assert.equal(result.item.vote_average,8.084);
  assert.equal(JSON.parse(result.cache.kpr20_i42).r,8.084);
});

test('source-provided KP rating wins over a zero dataset record and never triggers suggest', async () => {
  const result=await run({id:42,title:'Голодные игры: Рассвет жатвы',release_date:'2026-11-18',vote_average:7.804,kp_rating:'7.6'},(p,c)=>{
    if(yearFixture(p,c))return;
    assert.fail('suggest must not be needed for a card that already has kp_rating');
  }, [2025,2026,2027]);
  assert.equal(result.item.vote_average,7.6);
  assert.equal(result.item.kp_rating,'7.6');
});

test('refreshed dataset rating wins on cards without source kp_rating', async () => {
  const gang=await run({id:43,title:'Гангстерленд',release_date:'2025-03-30',vote_average:8.687},(p,c)=>{
    if(yearFixture(p,c))return;
    assert.fail('suggest must not be needed for a refreshed dataset record');
  }, [2025,2026]);
  assert.equal(gang.item.vote_average,8.253);
  const okolo=await run({id:44,title:'Околоточный',release_date:'2026-01-01',vote_average:8.1},(p,c)=>{
    if(yearFixture(p,c))return;
    assert.fail('suggest must not be needed for a refreshed dataset record');
  }, [2026]);
  assert.equal(okolo.item.vote_average,7.338);
});

test('a card without a TMDB vote_average still gets the KP rating', async () => {
  const result = await run({id:42,title:'Мать',release_date:'1989-01-01',vote_average:undefined}, (p,c)=>{
    if(yearFixture(p,c))return;
    assert.fail('suggest must not be needed');
  });
  assert.equal(result.item.vote_average,8.084);
  assert.ok(result.cache.kpr20_i42);
});

test('card grids never call Kinopoisk suggest, so the rate-limit pause cannot fire', async () => {
  const result=await run({id:43,title:'Совершенно неизвестный фильм',release_date:'2027-01-01',vote_average:7},(p,c)=>{
    if(yearFixture(p,c))return;
    if(/graphql/.test(p.url))return c.complite({data:{suggest:{top:{movies:[]}}}});
    c.error({status:0});
  }, [2027]);
  assert.equal(result.requests.filter(u=>/graphql/.test(u)).length,0,JSON.stringify(result.requests));
  assert.equal(result.item.vote_average,7);
});

test('suggest stays off even when the dataset is switched off', async () => {
  const result=await run({id:42,title:'Мать',original_title:'Mamma',release_date:'1989-01-01',vote_average:7,snapshot:false},(p,c)=>{
    if(/graphql/.test(p.url))return c.complite({data:{suggest:{top:{movies:[]}}}});
    c.error({status:0});
  }, [1989]);
  assert.equal(result.requests.filter(u=>/graphql/.test(u)).length,0,JSON.stringify(result.requests));
  assert.equal(result.item.vote_average,7);
  assert.ok(!result.cache.kpr20_i42);
});
