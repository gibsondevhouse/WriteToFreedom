import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';
import { createWorker } from '../server/app.js';
import { requestOwner, isTrustedIdentityHost } from '../server/identity.js';
import { d1Adapter } from '../scripts/sqlite-adapter.mjs';

function setup(extraEnv={}){
 const sqlite=new DatabaseSync(':memory:');
 for(const file of readdirSync('drizzle').filter(f=>f.endsWith('.sql')).sort())sqlite.exec(readFileSync('drizzle/'+file,'utf8'));
 const worker=createWorker({}),env={DB:d1Adapter(sqlite),...extraEnv};
 return (origin,path,owner,method='GET',body)=>worker.fetch(new Request(origin+path,{method,headers:{...(owner?{'oai-authenticated-user-id':owner}:{}),...(body===undefined?{}:{origin,'content-type':'application/json'})},...(body===undefined?{}:{body:JSON.stringify(body)})}),env);
}

test('the Sites edge hostname is trusted; lookalikes and direct Worker hosts are not',()=>{
 for(const host of ['writetofreedom.example.chatgpt.site','a.chatgpt.site','A.CHATGPT.SITE'])assert.equal(isTrustedIdentityHost(host,{}),true,host);
 for(const host of ['chatgpt.site','.chatgpt.site','evilchatgpt.site','chatgpt.site.evil.example','write-to-freedom.someone.workers.dev','127.0.0.1','localhost',''])assert.equal(isTrustedIdentityHost(host,{}),false,host);
});

test('extra trusted hosts are exact, case-insensitive matches only',()=>{
 const env={TRUSTED_IDENTITY_HOSTS:' Novel.Example , writer.example '};
 assert.equal(isTrustedIdentityHost('novel.example',env),true);
 assert.equal(isTrustedIdentityHost('writer.example',env),true);
 assert.equal(isTrustedIdentityHost('sub.novel.example',env),false);
 assert.equal(isTrustedIdentityHost('novel.example.evil',env),false);
 assert.equal(isTrustedIdentityHost('anything',{TRUSTED_IDENTITY_HOSTS:42}),false);
});

test('a forged identity header on a directly reached Worker gets no identity',async()=>{
 const request=setup();
 const edge='https://wtf.chatgpt.site',direct='https://write-to-freedom.attacker.workers.dev';
 // The victim saves a character through the edge.
 const id=crypto.randomUUID();
 assert.equal((await request(edge,'/api/characters','victim','POST',{id,name:'Secret'})).status,201);
 assert.equal((await request(edge,'/api/characters/'+id,'victim')).status,200);
 // Every private API refuses the same header when the request did not come through the edge.
 for(const path of ['/api/characters','/api/characters/'+id,'/api/factions','/api/locations','/api/lore','/api/story-arcs','/api/chapters','/api/scenes','/api/timeline','/api/dashboard']){
  const response=await request(direct,path,'victim');
  assert.equal(response.status,401,path+' '+await response.clone().text());
 }
 assert.equal((await request(direct,'/api/characters','victim','POST',{id:crypto.randomUUID(),name:'Planted'})).status,401);
 // The victim's data is untouched and still readable through the edge.
 const list=await (await request(edge,'/api/characters','victim')).json();
 assert.ok(list.characters.some(c=>c.id===id));
 assert.ok(!list.characters.some(c=>c.name==='Planted'));
});

test('server-rendered private profiles also refuse untrusted identity',async()=>{
 const request=setup();
 assert.equal((await request('https://direct.example','/characters/claude/','victim')).status,401);
 assert.equal((await request('https://wtf.chatgpt.site','/characters/claude/','victim')).status,200);
});

test('malformed owner IDs are rejected even on a trusted host',()=>{
 const make=owner=>new Request('https://wtf.chatgpt.site/api/lore',{headers:{'oai-authenticated-user-id':owner}});
 assert.equal(requestOwner(make('user-abc123'),{}),'user-abc123');
 assert.equal(requestOwner(make('x'.repeat(257)),{}),null);
 assert.equal(requestOwner(new Request('https://wtf.chatgpt.site/api/lore'),{}),null);
});
