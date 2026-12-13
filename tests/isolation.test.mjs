import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {runInNewContext} from 'node:vm';

const source=readFileSync(new URL('../isolation.js',import.meta.url),'utf8');
const scope='https://example.test/workbenches/film/';
const file='releases/'+'a'.repeat(24)+'/static/command-search.js';

function simulate(path, replies, init={}) {
  let handle, pending;
  const calls=[];
  const request = new Request(new URL(path,scope), init);
  const self={registration:{scope},addEventListener:(event,listener)=>{
    assert.equal(event,'fetch');
    handle=listener;
  }};
  runInNewContext(source,{self, Headers, Response, setTimeout:fn=>fn(),
    async fetch(req,opts){
      assert.equal(req.url,request.url);
      calls.push(opts?.cache||'default');
      const reply=replies.shift();
      if (reply instanceof Error) throw reply;
      return new Response('asset',typeof reply==='number'?{status:reply}:reply);
    }
  });
  handle({request, respondWith:value=>{pending=value}});
  return {pending,calls};
}

test('retry immutable files on transient errors, bounded to three attempts', async()=>{
  for(const seq of [[503,200],[new TypeError('disconnected'),504,200],[502,502,502,200]]) {
    const expected = seq.slice(0,3);
    const {pending,calls}=simulate(file,seq);
    assert.equal((await pending).status,expected.at(-1));
    assert.deepEqual(calls,['default','reload','reload'].slice(0,expected.length));
  }
});

test('honor explicit server instructions, permanent failure and access limits', async()=>{
  for (const reply of [403,404,429,{status:503,headers:{'Retry-After':'60'}}]) {
    const {pending,calls}=simulate(file,[reply,200]);
    assert.equal((await pending).status,reply.status||reply);
    assert.equal(calls.length,1);
  }
});

test('no replay of experiments, helper traffic, other apps or partial downloads', ()=>{
  for (const [path,init] of [['../pl/workbench.js'],['api/save'],['https://example.test/other/'],
      ['release.json'],['http://127.0.0.1:8765/'],[file,{method:'POST'}],[file,{headers:{Range:'bytes=8-'}}]]) {
    const {pending,calls}=simulate(path,[],init);
    assert.equal(pending,undefined);
    assert.equal(calls.length,0);
  }
});
