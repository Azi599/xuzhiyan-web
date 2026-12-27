// Only temporary files and a loopback-free, in-memory transport. No model calls.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';

const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'xzy-regression-'));
const prev=globalThis.fetch;
process.env.XZY_DATA_ROOT=tmp;
process.env.XZY_NO_AUTO_UPDATE='1';
process.env.XZY_OFFICIAL_ENDPOINT='https://local.invalid/terminal';
process.env.XZY_ADVISOR_URL='https://local.invalid/graph';
process.env.XZY_PROVIDER='official';
process.env.XZY_DISABLE_ADVISOR='1';
for (const k of ['XZY_LLM_API_KEY','OPENAI_API_KEY','XZY_DATA_DIR','XZY_CLAIMS_PATH','XZY_MCP_TOKENS'])delete process.env[k];
let terminal=async()=>new Response('',{status:503});
globalThis.fetch=async(url,options)=>{
  if(String(url).endsWith('/search-graph')) return Response.json({ok:true,ready:false,warnings:['graph_engine_not_ready']});
  assert.equal(String(url),process.env.XZY_OFFICIAL_ENDPOINT);
  return terminal(JSON.parse(options.body));
};
const reports=await import('../server/analyzer.mjs');
const second=await import('../server/analyzer.mjs?isolated-module');
const {handleMcpRpcMessage:rpc}=await import('../server/mcp_core.mjs');
const auth={userId:'test-owner',scopes:['reports:read','reports:write','sessions:read','chat:ask']};
const owner=auth.userId;
let seq=0;
async function call(name,args) {
  const res=await rpc({id:++seq,jsonrpc:'2.0',method:'tools/call',params:{name,arguments:args}},auth);
  return res.error ? {error:res.error.code} : JSON.parse(res.result.content[0].text);
}
after(()=>{globalThis.fetch=prev;fs.rmSync(tmp,{recursive:true,force:true})});

test('catalog uses named fields; the explanations are not independent claims',async()=>{
  const index=await (await import('../server/kb_index.mjs')).getKnowledgeIndex();
  assert.equal(index.stats.nodeCount,5043);
  assert.equal(index.stats.nodeTextCount,1687);
  assert.equal(index.stats.claimCount,43);
  const catalog=JSON.parse(fs.readFileSync(new URL('../server/graph_catalog.json',import.meta.url)));
  for(const [id,[,uses,reach]]of Object.entries(catalog.publicNodes)){
    const node=index.getNodeById(id);
    assert.equal(node.uses,uses);assert.equal(node.reach,reach);assert(node.isPublic);
  }
});

test('report operations are replayable and target a single revision', async()=>{
  const create={context:'TRACE-01',ownerId:owner,operationId:'create-1'};
  const first=reports.createReportJob(create);
  assert.equal(reports.createReportJob(create).id,first.id);
  assert.throws(()=>reports.createReportJob({...create,context:'TRACE-02'}),e=>e.httpStatus===409);
  reports.cancelReportJob(first.id,owner,{operationId:'cancel-0',expectedRevision:0});
  const opts={operationId:'append-1',expectedRevision:0};
  for(let k=0;k<2;k++)reports.appendReportContext(first.id,owner,'REV-A',[],null,opts);
  const queued=reports.cancelReportJob(first.id,owner,{operationId:'cancel-0',expectedRevision:0});
  assert.equal(queued.status,'queued');
  assert.equal(queued.revision,1);
  assert.equal(queued.revisions.length,1);
  assert.throws(()=>reports.cancelReportJob(first.id,owner,{expectedRevision:0}),e=>e.httpStatus===409);
  second.deleteReportJob(first.id,owner,{expectedRevision:1});
  await sleep(15);
  assert.equal(reports.loadJob(first.id),null);
  assert.equal(reports.loadJobVisualHtml(first.id),null);
  assert.throws(()=>reports.createReportJob(create),e=>e.httpStatus===410);
});

test('validation is side effect free and retry does not consume a second slot',()=>{
  const before=reports.listJobs(owner).length;
  assert.throws(()=>reports.createReportJob({ownerId:owner,context:'INPUT',llmConfig:{customHeaders:{'Bad Name':'bad'}}}),e=>e.httpStatus===400);
  assert.throws(()=>reports.createReportJob({ownerId:owner,context:'X'.repeat(20000)}),e=>e.httpStatus===400);
  assert.equal(reports.listJobs(owner).length,before);
});

test('a recorded failure does not appear in the list of readable resources', async()=>{
  const id=reports.createReportJob({ownerId:owner,context:'STATUS'}).id;
  reports.cancelReportJob(id,owner);
  const result=await rpc({id:++seq,jsonrpc:'2.0',method:'resources/list'},auth);
  assert(!result.result.resources.some(r=>r.uri.includes(id)));
  assert((await call('generate_relationship_report',{action:'get',reportId:id})).error);
});

const source=process.env.XZY_TEST_V4;
if (source) {
  const raw=fs.readFileSync(source);
  assert.equal(createHash('sha256').update(raw).digest('hex'),'79b9826da0cbaf8db13302cead1c47071b8f1569f6e1f18722355a45de61587f');
  const cases=JSON.parse(raw.toString('utf8')).cases;
  assert.equal(cases.length,50);
  const q=cases[0].title;
  const until=async(id,desired)=>{
    for(let n=0;n<250;n++){
      const job=reports.loadJob(id);
      if(job?.status===desired)return job;
      await sleep(50);
    }
    assert.fail('missing terminal state: '+desired);
  };
  test('first failure terminates the stage; empty results never enter sessions',async()=>{
    const job=reports.createReportJob({context:q,ownerId:owner,depth:'quick'});
    const end=await until(job.id,'failed');
    assert(!end.storyDeck && !end.markdownReport && end.progress<100);
    terminal=async()=>Response.json({reply:'{}'});
    const response=await call('answer_relationship_question',{question:q});
    assert.equal(response.error,-32010);
    assert.deepEqual((await import('../server/auth_store.mjs')).listUserSessions(owner),[]);
  });
  test('selected completed report remains usable with portable retrieval; blank selection stays blank',async()=>{
    const payload={summary:'UNIQUE_BASELINE',answer:'ACK',directVerdict:'CONCLUSION',
      breaches:[{title:'B',surface:'S'}],surface:'S',rootAxiom:'R',criticNotes:['CHECK'],riskLevel:'low'};
    terminal=async()=>Response.json({reply:JSON.stringify(payload)});
    const job=reports.createReportJob({context:q,ownerId:owner,depth:'quick'});
    const end=await until(job.id,'completed');
    assert.equal(end.quality,'limited');
    let seen=false;
    terminal=async body=>{seen=body.query.includes('UNIQUE_BASELINE');return Response.json({reply:JSON.stringify(payload)})};
    const evaluate=(args)=>call('evaluate_relationship_change',{currentSituation:q,...args});
    assert.equal((await evaluate({})).comparedReportCount,0);assert(!seen);
    assert.equal((await evaluate({reportIds:[]})).comparedReportCount,0);assert(!seen);
    const selected=await evaluate({reportIds:[job.id,job.id]});
    assert.equal(selected.comparedReportCount,1);
    assert.deepEqual(selected.limitedReportIds,[job.id]);assert(seen);
  });
}
