import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {coursebookApi,updateStudy} from '../lib/coursebook-sync.ts';

function fixture() {
  const db = new DatabaseSync(':memory:');
  const env = {COURSEBOOK_MAIL_TOKEN:'a'.repeat(64), DB:{prepare(sql){
    const statement = db.prepare(sql);
    let args = [];
    return {bind(...values){args=values;return this;},first(){return statement.get(...args);},run(){return statement.run(...args);}};
  }}};
  const base = 'https://rettheory.top/api/account/coursebook';
  const api = (path, user, method = 'GET', body, headers = {}) =>
    coursebookApi(new Request(base+path,{method,headers:{'X-Coursebook':'1',...headers},body}),env,
      async req=>{
        assert.equal(req.url,'https://rettheory.top/api/auth/me');
        return user ? Response.json({user}) : Response.json({}, {status:401});
      });
  const owner = {id:'reader-a',uid:'10000000',email:'a@example.org'};
  const another = {...owner,id:'reader-b'};
  const input = {bookId:randomUUID(),nonce:randomUUID(),emailHash:createHash('sha256').update(owner.email).digest('hex')};
  async function approve(user,origin = 'https://red.rettheory.top') {
    const body=JSON.stringify(input);
    return api('/authorize',user,'POST',body,{Origin:origin,'Content-Type':'application/json','Content-Length':String(body.length)});
  }
  const counts={xi:{total:100,graded:42,stars:7,wrong:9},mao:{total:340,graded:200,stars:3,wrong:30},history:{total:500,graded:63,stars:15,wrong:0}};
  const job={action:'bind',token:env.COURSEBOOK_MAIL_TOKEN,bookId:input.bookId,nonce:input.nonce,generation:randomUUID(),revision:1,counts};
  return {env,api,owner,another,approve,job,counts};
}
test('only the current reader can view private counts and only red can request a grant',async()=>{
  const {env,api,owner,another,approve,job,counts}=fixture();
  assert.equal((await api('',null)).status,401);
  assert.equal((await api('?uid=10000000',another)).status,404);
  assert.equal((await api('',owner,'GET',undefined,{Origin:'https://red.rettheory.top'})).status,403);
  assert.equal((await approve(owner,'https://other.example')).status,403);
  assert.equal((await approve(null)).status,401);
  const result=await approve(owner);
  assert.equal(result.headers.get('Access-Control-Allow-Origin'),'https://red.rettheory.top');
  job.proof=(await result.json()).proof;
  for(const change of [{nonce:randomUUID()},{bookId:randomUUID()},{token:'b'.repeat(64)},{proof:job.proof+'XX'}]){
    assert.equal((await updateStudy(env,{...job,...change})).ok,false);
  }
  const copy=structuredClone(counts);
  copy.history.notes=['this must never be stored'];
  assert.equal((await updateStudy(env,{...job,counts:copy})).ok,true);
  const own=await api('',owner);
  assert.match(own.headers.get('Cache-Control'),/no-store/);
  assert.deepEqual(await own.json(),{counts});
  assert.deepEqual(await (await api('',another)).json(),{counts:null});
  assert.equal((await updateStudy(env,{...job,proof:(await (await approve(another)).json()).proof})).error,'taken');
});
test('only newer revisions count and delayed writes cannot restore an unlinked account',async()=>{
  const {env,api,owner,another,approve,job,counts}=fixture();
  job.proof=(await (await approve(owner)).json()).proof;
  assert.ok((await updateStudy(env,job)).ok);
  const update={...job,action:'publish',revision:3,counts:structuredClone(counts)};
  update.counts.history.stars++;
  assert.ok((await updateStudy(env,update)).ok);
  await updateStudy(env,{...job,action:'publish',revision:2});
  assert.deepEqual((await (await api('',owner)).json()).counts,update.counts);
  const remove=user=>api('',user,'DELETE',undefined,{Origin:'https://rettheory.top'});
  await remove(another);
  assert.deepEqual((await (await api('',owner)).json()).counts,update.counts);
  await remove(owner);
  assert.equal((await updateStudy(env,update)).error,'missing');
  assert.equal((await (await api('',owner)).json()).counts,null);
});
