'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const src = fs.readFileSync(require.resolve('../kp-rating.js'),'utf8');
class El {
  constructor(cls,text=''){this.className=cls;this.nodeType=1;this.textContent=text;this.innerText=text;this.children=[];this.classList={add:(...cs)=>{this.className=this.className+' '+cs.join(' ')},remove(){},contains(){return false;}};}
  appendChild(c){this.children.push(c);}
  setAttribute(k,v){this[k]=v;}
  getAttribute(k){return this[k];}
  querySelector(s){
    if(s==='.card__view')return this.children.find(c=>c.className==='card__view')||null;
    const view=s==='.card__view'?this:this.children.find(c=>c.className==='card__view');
    const badge=(view||{children:[]}).children.find(c=>c.className.split(' ').includes('card__vote'))||null;
    if(s==='.card__view .card__vote'||s==='.card__vote')return badge;
    if(s==='.card__title')return this.children.find(c=>c.className==='card__title')||null;
    if(s==='.card__age')return this.children.find(c=>c.className==='card__age')||null;
    return null;
  }
  querySelectorAll(){return [];}
}
test('original title database lookup updates the card after year load',async()=>{
  let card,badge,observer,http;
  http=[];
  card=new El('card');card.appendChild(new El('card__view'));card.appendChild(new El('card__title','Зелёная книга'));card.appendChild(new El('card__age','2018'));
  const handlers={};
  const Lampa={Listener:{follow(k,f){handlers[k]=f}},Storage:{field(k){return ['kpr_replace','kpr_colors','kpr_snapshot','kpr_debug'].includes(k)?true:undefined}},Manifest:{},Noty:{show(){}},SettingsApi:{addComponent(){},addParam(){}},Android:{httpReq(p,c){http.push(p.url);const m=p.url.match(/data\/(\d+)\.json$/);if(m)return c.complite(JSON.parse(fs.readFileSync('data/'+m[1]+'.json','utf8')));c.error({status:0})}}};
  const doc={head:{appendChild(){}},body:new El('body'),createElement(){return new El('')},querySelectorAll(){return [card]},querySelector(){return null}};
  const win={Lampa,document:doc,localStorage:{getItem(k){if(k==='kpr19_dbman')return JSON.stringify({t:Date.now(),years:{2018:{n:1}}});},setItem(){},removeItem(){},length:0},AndroidJS:{}};
  win.MutationObserver=function(cb){observer=cb;this.observe=()=>{};this.disconnect=()=>{}};
  vm.runInNewContext(src,{window:win,document:doc,console,setTimeout,clearTimeout,MutationObserver:function(cb){observer=cb;this.observe=()=>{};this.disconnect=()=>{}}});
  // card_data carries both names; main DOM title is intentionally different.
  card.card_data={id:42,title:'Зелёная книга',original_title:'Green Book',release_date:'2018-11-16'};
  observer([{addedNodes:[card]}]);
  assert.equal(typeof observer,'function');
  await new Promise(r=>setTimeout(r,30));
  badge=card.querySelector('.card__vote');
  assert.ok(badge,JSON.stringify({requests:http,cache:win.localStorage.getItem('kpr19_i42')}));
  assert.equal(badge.innerText,'8.6');assert.equal(badge.getAttribute('data-kpr'),'1');
});

test('a film filed in the adjacent dataset year gets a badge', async () => {
  let card,badge,observer;
  const http=[];
  card=new El('card');card.appendChild(new El('card__view'));card.appendChild(new El('card__title','В той стране'));card.appendChild(new El('card__age','1998'));
  const handlers={};
  const Lampa={Listener:{follow(k,f){handlers[k]=f}},Storage:{field(k){return ['kpr_replace','kpr_colors','kpr_snapshot','kpr_debug'].includes(k)?true:undefined}},Manifest:{},Noty:{show(){}},SettingsApi:{addComponent(){},addParam(){}},Android:{httpReq(p,c){http.push(p.url);const m=p.url.match(/\/data\/(\d+)\.json$/);if(m)return c.complite(JSON.parse(fs.readFileSync('data/'+m[1]+'.json','utf8')));c.error({status:0})}}};
  const doc={head:{appendChild(){}},body:new El('body'),createElement(){return new El('')},querySelectorAll(){return [card]},querySelector(){return null}};
  const win={Lampa,document:doc,localStorage:{getItem(k){if(k==='kpr19_dbman')return JSON.stringify({t:Date.now(),years:{1997:{n:1},1998:{n:1}}});},setItem(){},removeItem(){},length:0},AndroidJS:{}};
  win.MutationObserver=function(cb){observer=cb;this.observe=()=>{};this.disconnect=()=>{}};
  vm.runInNewContext(src,{window:win,document:doc,console,setTimeout,clearTimeout,MutationObserver:win.MutationObserver});
  card.card_data={id:41393,title:'В той стране',release_date:'1998-01-01',vote_average:0};
  observer([{addedNodes:[card]}]);
  await new Promise(r=>setTimeout(r,30));
  badge=card.querySelector('.card__vote');
  assert.ok(badge,JSON.stringify({requests:http,cache:win.localStorage.getItem('kpr19_i41393')}));
  assert.equal(badge.innerText,'7.9');
});

test('the rated 1989 film wins over an unrated 1990 namesake on the card', async () => {
  let card,badge,observer;
  const http=[];
  card=new El('card');card.appendChild(new El('card__view'));card.appendChild(new El('card__title','Мать'));card.appendChild(new El('card__age','1990'));
  const Lampa={Listener:{follow(){}},Storage:{field(k){return ['kpr_replace','kpr_colors','kpr_snapshot','kpr_debug'].includes(k)?true:undefined}},Manifest:{},Noty:{show(){}},SettingsApi:{addComponent(){},addParam(){}},Android:{httpReq(p,c){http.push(p.url);const m=p.url.match(/\/data\/(\d+)\.json$/);if(m)return c.complite(JSON.parse(fs.readFileSync('data/'+m[1]+'.json','utf8')));c.error({status:0})}}};
  const doc={head:{appendChild(){}},body:new El('body'),createElement(){return new El('')},querySelectorAll(){return [card]},querySelector(){return null}};
  const win={Lampa,document:doc,localStorage:{getItem(k){if(k==='kpr19_dbman')return JSON.stringify({t:Date.now(),years:{1989:{n:1},1990:{n:1}}});},setItem(){},removeItem(){},length:0},AndroidJS:{}};
  win.MutationObserver=function(cb){observer=cb;this.observe=()=>{};this.disconnect=()=>{}};
  vm.runInNewContext(src,{window:win,document:doc,console,setTimeout,clearTimeout,MutationObserver:win.MutationObserver});
  card.card_data={id:41393,title:'Мать',release_date:'1990-01-01',vote_average:7};
  observer([{addedNodes:[card]}]);
  await new Promise(r=>setTimeout(r,30));
  badge=card.querySelector('.card__vote');
  assert.ok(badge,JSON.stringify(http));
  assert.equal(badge.innerText,'8.1');
});

test('a card with no TMDB vote gets a new badge from the source kp_rating', async () => {
  let card,badge,observer;
  const http=[];
  card=new El('card');card.appendChild(new El('card__view'));card.appendChild(new El('card__title','До встречи в Тоскане'));card.appendChild(new El('card__age','2026'));
  const Lampa={Listener:{follow(){}},Storage:{field(k){return ['kpr_replace','kpr_colors','kpr_snapshot','kpr_debug'].includes(k)?true:undefined}},Manifest:{},Noty:{show(){}},SettingsApi:{addComponent(){},addParam(){}},Android:{httpReq(p,c){http.push(p.url);if(/graphql/.test(p.url))return c.error({status:429});const m=p.url.match(/\/data\/(\d+)\.json$/);if(m)return c.complite(JSON.parse(fs.readFileSync('data/'+m[1]+'.json','utf8')));c.error({status:0})}}};
  const doc={head:{appendChild(){}},body:new El('body'),createElement(){return new El('')},querySelectorAll(){return [card]},querySelector(){return null}};
  const win={Lampa,document:doc,localStorage:{getItem(k){if(k==='kpr19_dbman')return JSON.stringify({t:Date.now(),years:{2025:{n:1},2026:{n:1},2027:{n:1}}});},setItem(){},removeItem(){},length:0},AndroidJS:{}};
  win.MutationObserver=function(cb){observer=cb;this.observe=()=>{};this.disconnect=()=>{}};
  vm.runInNewContext(src,{window:win,document:doc,console,setTimeout,clearTimeout,MutationObserver:win.MutationObserver});
  card.card_data={id:1438212,title:'До встречи в Тоскане',release_date:'2026-01-01',vote_average:0,kp_rating:'6.9'};
  observer([{addedNodes:[card]}]);
  await new Promise(r=>setTimeout(r,30));
  badge=card.querySelector('.card__vote');
  assert.ok(badge,JSON.stringify({http,children:card.children.map(c=>c.className)}));
  assert.equal(badge.innerText,'6.9');
  assert.ok(!http.some(u=>/graphql/.test(u)),JSON.stringify(http));
});

test('a card with no TMDB vote and a confirmed missing KP rating gets a dash badge', async () => {
  let card,badge,observer;
  const http=[];
  card=new El('card');card.appendChild(new El('card__view'));card.appendChild(new El('card__title','До встречи в Тоскане'));card.appendChild(new El('card__age','2026'));
  const Lampa={Listener:{follow(){}},Storage:{field(k){return ['kpr_replace','kpr_colors','kpr_snapshot','kpr_debug'].includes(k)?true:undefined}},Manifest:{},Noty:{show(){}},SettingsApi:{addComponent(){},addParam(){}},Android:{httpReq(p,c){http.push(p.url);if(/graphql/.test(p.url))return c.error({status:429});const m=p.url.match(/\/data\/(\d+)\.json$/);if(m)return c.complite(JSON.parse(fs.readFileSync('data/'+m[1]+'.json','utf8')));c.error({status:0})}}};
  const doc={head:{appendChild(){}},body:new El('body'),createElement(){return new El('')},querySelectorAll(){return [card]},querySelector(){return null}};
  const win={Lampa,document:doc,localStorage:{getItem(k){if(k==='kpr19_dbman')return JSON.stringify({t:Date.now(),years:{2025:{n:1},2026:{n:1},2027:{n:1}}});},setItem(){},removeItem(){},length:0},AndroidJS:{}};
  win.MutationObserver=function(cb){observer=cb;this.observe=()=>{};this.disconnect=()=>{}};
  vm.runInNewContext(src,{window:win,document:doc,console,setTimeout,clearTimeout,MutationObserver:win.MutationObserver});
  card.card_data={id:1438212,title:'До встречи в Тоскане',release_date:'2026-01-01',vote_average:0};
  observer([{addedNodes:[card]}]);
  await new Promise(r=>setTimeout(r,30));
  badge=card.querySelector('.card__vote');
  assert.ok(badge,JSON.stringify({http,children:card.children.map(c=>c.className)}));
  assert.equal(badge.innerText,'–');
  assert.ok(!http.some(u=>/graphql/.test(u)),JSON.stringify(http));
});

test('source kp_rating replaces the native vote without a suggest request', async () => {
  let card,badge,observer;
  const http=[];
  const view=new El('card__view');
  view.appendChild(new El('card__vote','7.8'));
  card=new El('card');card.appendChild(view);card.appendChild(new El('card__title','Голодные игры: Рассвет жатвы'));card.appendChild(new El('card__age','2026'));
  const Lampa={Listener:{follow(){}},Storage:{field(k){return ['kpr_replace','kpr_colors','kpr_snapshot','kpr_debug'].includes(k)?true:undefined}},Manifest:{},Noty:{show(){}},SettingsApi:{addComponent(){},addParam(){}},Android:{httpReq(p,c){http.push(p.url);if(/graphql/.test(p.url))return c.error({status:429});const m=p.url.match(/\/data\/(\d+)\.json$/);if(m)return c.complite(JSON.parse(fs.readFileSync('data/'+m[1]+'.json','utf8')));c.error({status:0})}}};
  const doc={head:{appendChild(){}},body:new El('body'),createElement(){return new El('')},querySelectorAll(){return [card]},querySelector(){return null}};
  const win={Lampa,document:doc,localStorage:{getItem(k){if(k==='kpr19_dbman')return JSON.stringify({t:Date.now(),years:{2025:{n:1},2026:{n:1},2027:{n:1}}});},setItem(){},removeItem(){},length:0},AndroidJS:{}};
  win.MutationObserver=function(cb){observer=cb;this.observe=()=>{};this.disconnect=()=>{}};
  vm.runInNewContext(src,{window:win,document:doc,console,setTimeout,clearTimeout,MutationObserver:win.MutationObserver});
  card.card_data={id:1300968,title:'Голодные игры: Рассвет жатвы',release_date:'2026-11-18',vote_average:7.804,kp_rating:'7.6'};
  observer([{addedNodes:[card]}]);
  await new Promise(r=>setTimeout(r,30));
  badge=card.querySelector('.card__vote');
  assert.ok(badge);
  assert.equal(badge.innerText,'7.6');
  assert.ok(!http.some(u=>/graphql/.test(u)),JSON.stringify(http));
});
